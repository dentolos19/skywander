# Feature Specifications

The rules, limits, and reasons behind each feature that the code does not explain by itself. [`PRODUCT.md`](../../PRODUCT.md) says what the app offers, the [Engineering Standards](standards.md) say how to change it safely, and [Backend Operations](../../src/backend/README.md) covers processing.

## Source Data

- NASA publishes SPHEREx in the public bucket `nasa-irsa-spherex` (`us-east-1`), which is read anonymously. Its layout is by release, planning period, processing version, and detector, so it cannot be searched by position. See [IRSA Cloud Access](https://irsa.ipac.caltech.edu/cloud_access/) and [SPHEREx Data Access](https://caltech-ipac.github.io/spherex-archive-documentation/spherex-data-access/).
- [IRSA SIA2](https://irsa.ipac.caltech.edu/ibe/sia.html) searches by position. `POS` tests whether a footprint intersects the field, and `BAND` takes meters and matches the wavelength range of a whole image. Newly released data can reach S3 before SIA. Use the cloud location that SIA returns instead of building file names.
- A Level 2 image is about 70 MB and holds calibrated flux, flags, variance, a zodiacal model, the PSF, and WCS-WAVE wavelengths. Wavelength varies across the detector, so an exposure can match the field and the band and still have no pixels at that wavelength inside the field. Archive matches are therefore always called candidates, never usable coverage. See [SPHEREx Data Products](https://caltech-ipac.github.io/spherex-archive-documentation/spherex-data-products/).
- WCS-WAVE is good enough for visualization. Scientific wavelength analysis needs the CWAVE and CBAND calibration products, which only the [calibrated difference](#on-demand-scientific-products) reads.
- Discovery asks live IRSA first and falls back to the app's own [observation index](../../src/backend/README.md#observation-metadata-index) when IRSA fails. A valid empty live answer is final. An empty answer from an incomplete or stale index means unknown coverage, never an empty sky. See [ADR 0083](../decisions/0083-live-irsa-with-index-fallback.md).

## On-Demand SPHEREx Regions

- **Field**: A square on a TAN projection, 0.05° to 1° wide and 0.5° by default, at a fixed 6.2 arcseconds per pixel. Clicks, wrapped right ascension, and the poles are handled on the sphere, not as a box of coordinates.
- **Dates**: Up to 31 UTC days, both ends included. Both DR1 and QR3 are searched together.
- **Wavelength**: One preset or a custom range of the form `L.LLL-H.HHHum` within 0.750–5.000 µm, fixed for every date of the request. The presets are in [`processing-version.json`](../../src/backend/processing-version.json). A wide range mixes wavelengths in one image: it never fills masked pixels, and equal limits do not make two images photometrically comparable. See [ADR 0090](../decisions/0090-fixed-wavelength-ranges.md).
- **Work Limits**: 1,000 source files, 8 GiB read, and 2 GiB written in total across retries; 30 minutes per attempt; and three attempts. Reaching a limit ends the request as limited and never publishes a partial result as complete. See [ADR 0047](../decisions/0047-region-work-budgets.md).
- **Identity**: The request hash covers geometry, absolute dates, wavelength, releases, pixel scale, and processing version. An equal request reuses the existing one. A nearby or containing region is never treated as equal. See [ADR 0105](../decisions/0105-exact-cached-region-selection.md).
- **Shared Work**: Requests are public and anonymous. Anyone can cancel an active job, which stops it for everyone, and the interface says so. See [ADR 0040](../decisions/0040-public-region-directory.md) and [ADR 0042](../decisions/0042-public-region-cancellation.md).
- **Retry and Refresh**: Retry continues with the same source list and what is left of the limits. Refresh searches the archive again and resets the limits. Both keep the last good result visible, and neither works across processing versions, so older requests need a new one. See [ADR 0050](../decisions/0050-versioned-region-jobs.md).
- **Outcomes**: No observations, no valid pixels at this wavelength, archive unavailable, and limit reached are different results, and each has its own message.

### Region Request Guidance

- The form only offers dates with archive matches, and Load Region stays disabled until they load. The default is the shortest recent span with at least three matches on two or more dates, so an older span can win over a newer, sparser one. See [ADR 0077](../decisions/0077-coverage-aware-region-selection.md) and [ADR 0078](../decisions/0078-available-observation-dates.md).
- When the archive is down, the form offers published results for exactly the same field and wavelength instead. They are labeled as saved results, not as what the archive holds. See [ADR 0081](../decisions/0081-cached-results-during-archive-outages.md).
- Opening an exact published match costs no quota and starts no work, even while quotas are exhausted or the archive is down.
- The time estimate is 6 seconds per photo at best and 12 seconds per photo plus a minute at worst, measured on local runs. Past the high end, the app says the job is slower than usual. After two minutes without an update it offers Retry, and the server still checks that the lease has really expired. See [ADR 0064](../decisions/0064-pre-submit-photo-count-and-time-range.md).
- The five suggested targets fill in the form but never submit it, and do not promise usable imagery of the object.

### Processing Quotas and Exact Cache Reuse

New work is limited to 100 requests a day for everyone and 10 an hour per connection. Waking the container for existing work has separate limits of 200 a day and 20 an hour. Region requests and scientific products share these counters, and failed or canceled work still counts. Only a trusted development build skips them, and the work limits above always apply. See [ADR 0043](../decisions/0043-region-quota-scope-and-reset.md) and [ADR 0104](../decisions/0104-shared-processing-quota-visibility.md).

The quotas in Menu are a snapshot, not a reservation. When the usage cannot be read, the menu shows it as unknown.

## Latest Valid Atlas Snapshots

- A snapshot is cumulative: each pixel shows its newest valid source up to that day, and earlier pixels stay visible under later holes. It mixes observation times, so it is neither a single exposure nor evidence of motion. `aligned.fits` keeps the time of every pixel.
- Missing and quality-masked pixels stay transparent. The thin blue borders follow the pixels that exist, while region outlines only show what was requested.
- All dates of a result share one brightness scale, taken from the 1st and 99th percentiles of its whole source list, so later dates do not clip. This changes the images, never the FITS values. See [ADR 0099](../decisions/0099-inventory-wide-display-ranges.md).
- A timeline shows the dates of exactly one published result. A shared link to an older snapshot opens the older result it belongs to, and the two are never mixed. See [ADR 0051](../decisions/0051-generation-scoped-timelines.md).

### Date Comparison

- Two dates can be compared across requests only when the region, geometry, pixel scale, releases, processing version, wavelength limits, and brightness scale are all equal. See [ADR 0080](../decisions/0080-compatible-cross-request-comparison.md).
- Two-Color draws date A in red and date B in cyan, so a mover shows as a red and cyan pair. Differences in coverage, wavelength, or brightness also create color, and the panel warns when a date covers less than 10% of the field.
- Contrast pivots on gray level 12, the typical dark sky in the published images, so the background stays dark: for gain g, the low cut is 12 − 12/g and the high cut is 12 + 243/g. See [ADR 0065](../decisions/0065-browser-comparison-and-display-tools.md).
- Aladin Lite 3.8.2 draws custom color maps opaque, so Two-Color shows black where date A has tiles but no photo.

### Region Exposure Playback

- Up to 12 individual exposures are prepared per result: the earliest and the latest, then the ones farthest in time from those already chosen. They share one grid and one brightness scale. The panel says how many of the available exposures are shown. See [ADR 0079](../decisions/0079-baseline-spanning-exposure-previews.md).
- Add shows (A+B)/2 and Difference shows B−A, where red is brighter in B and cyan is brighter in A. Both need usable pixels in both frames. This is arithmetic on 8-bit display values, not flux subtraction, a better signal-to-noise ratio, or a detection. See [ADR 0085](../decisions/0085-visual-exposure-arithmetic.md).

## On-Demand Spectrum

Analysis → Brightness measures the center of the selected region in every DR1 and QR3 exposure that covers it, independently of the imagery. See [ADR 0074](../decisions/0074-on-demand-spectrum-in-container-server.md) and [ADR 0086](../decisions/0086-position-spectra-and-time-exploration.md).

- **Method**: A 21 × 21 pixel window is fitted with the exposure's effective PSF and a constant background, by variance-weighted least squares. The PSF has 33 × 33 samples, five per detector pixel. The header `OMEGA_MEDIAN` is a pixel area in square arcseconds. Reading the PSF as pixel-sampled, or the area as steradians, once gave fluxes wrong by orders of magnitude.
- **Usable Points**: A fit needs at least 60 usable pixels and at least 0.7 of the source's light on usable pixels. Without the second rule, the saturated star R Draconis returned fluxes up to 1e19 mJy.
- **Outcomes**: Every exposure counts once, as a point, `masked`, `edge` (within 10 pixels of the detector edge), or `failed`, and the panel reports each count.
- **Error Bars**: The fit error, scaled by √(reduced χ²) when that exceeds 1, plus 5% in quadrature. The 5% is an allowance measured on five steady stars (WISE W1 9.0 to 10.1 mag, July to October 2026), whose scatter was 2.1 to 2.4% on detector 4 and 3.9 to 4.9% on detector 1.
- **Known Bias**: Flux at 3.37 µm was 2 to 9% below WISE W1, with a median of 3%. Nothing was checked at 0.75 to 1.1 µm, and the checks used QR3 only. Do not call the result calibrated photometry beyond this.
- **Limits**: 1 to 125 days, 120 exposures, two spectra at a time, and an hour of edge caching. More exposures than the limit return an error with advice to shorten the range, never a cut-off spectrum. An answer with a failed read or an incomplete index is not cached.
- **Over Time**: The time view compares points of one detector whose wavelengths differ by at most half the smaller bandwidth. It shows dated points only, with no interpolation and no claim of variability.
- **Flags**: Hollow points have a contamination flag at the source. Flagged pixels are already left out of the fit; the names explain why nearby light may still matter.

## Candidate Detection

A candidate is a possible moving source that needs investigation. Every label, panel, and API answer says so, and nothing is called a discovery. The detector and its measured limits are in [ADR 0100](../decisions/0100-uncertainty-aware-motion-candidates.md) and the [accuracy research](motion-candidate-accuracy.md).

- **When It Runs**: Only when a visitor chooses Run Candidate Search. The search is a separate product that uses the published result's own source list, so it can fail without affecting the imagery. See [ADR 0093](../decisions/0093-on-demand-candidate-searches.md).
- **Position Fits**: A pixel-integrated Gaussian with a local background. A fit is kept only with at least 15 valid aperture pixels, convergence within 50 evaluations, no parameter at its bound, full rank, a reduced χ² of at most 5, and an uncertainty below one pixel. The uncertainty is never set below 0.05 pixels.
- **Tracks**: A track needs three different observation times and significant motion. A second fit lets each detector band have its own offset. When color and time cannot be told apart, the result is insufficient evidence.
- **Artifact Suspect**: At least two, and at least half, of the positions recur at other times in overlapping bands, while the fitted path moves more than two pixels and more than three times the combined error. That is a path made of different fixed stars. One star crossing is not enough to fail a track.
- **Known Objects**: JPL Small-Body Identification is checked for up to 12 exposures within 240 seconds. An unanswered check is `not_completed` and the candidate is labeled unverified; it is never reported as having no match.
- **Outcomes**: A run is complete, incomplete (more than 150 exposures or 200,000 pairs), or skipped (fewer than three usable exposures). Not searched, failed, and searched with no candidates are shown as different things.
- **Scores**: They rank what to review first and are not probabilities. The significance screen is not a false-discovery rate.

### Candidate Exposure Investigation

- Up to 200 candidates each get at most 12 cutouts on one fixed grid, north up, with one brightness scale. Up to two exposures without a detection are kept, because an absence is evidence too. See [ADR 0058](../decisions/0058-candidate-exposure-cutouts.md).
- A solid circle marks a measured position and a dashed circle a fitted one. A missing detection is not the same as missing coverage, which is labeled separately. The viewer warns that the wavelength differs between frames and can change the brightness.
- A path longer than 640 pixels gets no cutouts rather than a crop that hides detections.

## On-Demand Scientific Products

Analysis → Spectral Imaging queues products that share the region workers, quotas, and limits. A finished product never changes. Retry keeps the inputs and the usage, and Start Again resets both. See [ADR 0087](../decisions/0087-on-demand-scientific-product-jobs.md).

- **DR1 Cube**: A cutout of the released all-sky cube at 12.9 arcseconds per pixel, with all 102 channels. Zero-based channels 50 and 51 are blank on purpose. The cube combines many observations, so it is neither one epoch nor a simultaneous spectrum, and its zodiacal light is already subtracted. See the [IRSA tutorial](https://caltech-ipac.github.io/irsa-tutorials/spherex-hipscube/) and [ADR 0088](../decisions/0088-official-spectral-cube-visualization.md).
- **False Color**: Three channels of a finished cube, drawn only where all three have valid pixels, with a square-root stretch between the 2nd and 99.5th percentiles. These are infrared channels, not visible colors.
- **Calibrated Difference**: B minus A in MJy/sr for a field of 0.05° to 0.1°, one channel, and two separate windows of up to 31 days within 400 days. It tries exposure pairs in order of overlap, at most 12 exposures per window, and takes the first pair that passes every check, which may not be the best in the archive.
  - Wavelengths come from the CWAVE and CBAND calibration, with the zodiacal model, common masks, registration checks, PSF matching, and a residual background offset applied.
  - Pixels outside the PSF zone of the field's center are masked. Do not loosen a check to force a result: an empty answer is valid and lists its reasons. See [ADR 0089](../decisions/0089-calibrated-epoch-subtraction.md) and [ADR 0097](../decisions/0097-mask-calibrated-psf-zones.md).
  - The variance is statistical only. Neighboring noise is correlated, and calibration, PSF, and background errors are not fully modeled, so a residual is not a significance or a confirmed source.
- The API counts channels from 0 and the interface from 1 to 102. The preview images are for display; measure on the FITS files.

## Sky Viewer

- The reference sky is DSS2 Color through the [MAST mirror](https://stpubdata.s3.us-east-1.amazonaws.com/mast/skybackgrounds/DSSColor/properties), because it stays reachable when the CDS hosts are not. See [ADR 0029](../decisions/0029-dss2-mast-mirror.md).
- Without a position in the address, the view opens on Orion. A link with only part of a position uses the whole-sky values, RA 270° and Dec 66.5607° at 360°, for the rest. See [ADR 0122](../decisions/0122-opening-view-and-label-density.md).
- An open region holds the camera: it opens at twice its width, zooms out to at most three times its width, and keeps the center inside its footprint, each with a 0.1° minimum for the view. Escape leaves the region without canceling its work.
- Switching to Free Exploration stops SPHEREx requests from the viewer, not background processing.
- Analysis tools use the selected region and offer no position of their own. Opening a panel never starts work. See [ADR 0092](../decisions/0092-region-analysis-controls.md).
- Closing or changing a panel keeps results and running indicators, and browsing regions does not overwrite the draft of a new one.
- Aladin's own context menu is disabled, including its long-press and mouse-up triggers, so the app's position menu is the only one. Shift+F10 opens it at the map center.

### Celestial Objects

- Labels, suggestions, and the Library use a pinned d3-celestial catalog: named stars to magnitude 6, Messier and other bright objects, and all 88 constellations. It is not complete. Entries that share a name are matched by their exact coordinates.
- Other names go to CDS Sesame and NASA MAST at the same time, and the first match wins. A name is unknown only when neither finds it. See [ADR 0121](../decisions/0121-color-previews-and-second-name-lookup.md).
- Identify Object looks for a bundled object within 15 screen pixels, then asks SIMBAD for the same distance, at most 1°.
- Known-object labels are reference information, not SPHEREx detections.
- Library pictures are 480×320 DSS2 color images from CDS, with NASA SkyView's red-band image as a stand-in that is kept for a day instead of 30. A response that is not a complete JPEG of that exact size is refused, because the services answer some failures with placeholder images. A change to how they are drawn needs a new URL version. See [ADR 0071](../decisions/0071-library-thumbnail-cache.md).

### Catalog Overlays and Contamination Flags

- Layers can add Gaia DR3 and AllWISE sources within 0.75° of the center, for views up to 1.5° wide, so the corners of a wide view can lie outside the search. At most 600 sources are shown, and the app says when that limit applies. See [ADR 0075](../decisions/0075-catalog-overlay-proxy.md).
- Gaia is read from ESA with a limit of 8 seconds, then from ARI Heidelberg with 17. The mirror's query leaves out the brightness sort, which can scan the whole catalog, so a cut-off answer from it is not necessarily the brightest. See [ADR 0098](../decisions/0098-gaia-partner-failover.md).
- AllWISE is read through IRSA Gator, which took about 3 seconds where IRSA's TAP service took 45 to 75. The magnitude limit drops from 15 to 13.5 and 12 as the radius grows.
- Red crosses mark sources with a quality warning: Gaia RUWE above 1.4 or a duplicated source, or an AllWISE contamination, extended-source, or blend flag.
- Positions keep the catalog's own epoch and are not moved to the SPHEREx observation date.
- A service that fails is reported as unavailable, never as an empty catalog.

## Shared Links

- A link restores the mode, region request, snapshot, candidate, product, camera, projection, labels, comparison, and overlays. It does not restore open panels, display adjustments, or measurements.
- An unusable value falls back to its default while the others still apply, so a mistyped or cut-off link opens the sky instead of an error page.
- With reduced motion, a shared blink comparison opens as a fade.
- The security headers forbid showing the app in a frame.

## Guided Walkthroughs

- The guides are optional and follow the visitor through the real controls. They never submit, cancel, refresh, or select scientific work. See [ADR 0108](../decisions/0108-adaptive-guided-walkthroughs.md).
- Each mode has at most seven lessons of one to four steps, with plain text under 130 characters. Scientific caveats stay in the panels.
- A lesson ends only through a named event from a real control. Its steps are ordered so that the furthest visible one is the right one: controls that open a panel first, then the controls inside it.
- A lesson that needs a region explains what is missing when none is open.
