# Planet X and SPHEREx

## Requested On-Demand Direction — November 9, 2026

The user wants visitors to select bounded sky regions, request SPHEREx observations and metadata, and reuse processed products from the private `main` bucket without an account. In the local SPHEREx UI, Regions loads fields and lists shared work, Analysis groups the selected field’s exploration tools, and Layers highlights published footprints. Projection, identification, and grid remain in the menu/header in both modes. Any visitor can cancel active shared work; existing published on-demand imagery remains available. The Worker runs in Cloudflare Containers. Fixed-field generation, moving-object/weekly comparison paths, and their old APIs have been retired; shared scientific processing remains. The release was deployed November 10, 2026 at 15:59:04 UTC, and inventoried obsolete production tables, rows, and bucket objects were removed during cutover. See [ADR 0052](adr/0052-private-main-bucket.md), [ADR 0053](adr/0053-retire-legacy-catalog.md), and the [deployment record](deployment.md).

## Atlas expansion update — November 3, 2026

The November 3 local implementation expanded SPHEREx imagery through adjacent bounded northern cells, independently versioned per wavelength, and displayed their layers together. That fixed-cell approach is historical; the current on-demand viewer publishes one HiPS layer per requested-region snapshot. Broader usable coverage still depends on actual accepted SPHEREx measurements. See the [processing specification](specs.md#resumable-atlas-processing).

## Official Challenge

Tekong is pursuing the NASA Space Apps challenge [Planet X and SPHEREx](https://www.spaceappschallenge.org/2026/challenges/planet-x-and-spherex/).

The challenge is categorized as **Advanced** and identifies **Astrophysics**, **Planets & Moons**, and **Software** as its principal skill areas.

## Problem Statement

Since 2025, NASA's SPHEREx mission has mapped the entire sky every six months in 102 bands of near-infrared light. Its observations contain more than one billion objects. Comets, asteroids, stars, brown dwarfs, and potentially undiscovered planets can reveal themselves by changing position between observations, but the volume of data makes manual inspection by any one person impractical.

The challenge is to create a **public-facing web tool** that displays SPHEREx sky images and makes it easy for anyone to quickly see how the sky changes over time.

## Official Challenge Text

Copied verbatim from the [official challenge page](https://www.spaceappschallenge.org/2026/challenges/planet-x-and-spherex/) (pasted by the team on November 14, 2026) so developers can check new work against the exact wording. Event: 2026 NASA Space Apps Challenge. Difficulty: Advanced. Subjects: Astrophysics, Planets & Moons, Software.

> Since 2025, NASA’s SPHEREx mission has been mapping the entire sky every six months in 102 bands of near-infrared light, returning images of more than a billion objects. Comets, asteroids, stars, brown dwarfs, and even new planets reveal themselves by shifting position between images, but no one person can sift through all that data alone. Your challenge is to create a public-facing web tool to display images of the sky from SPHEREx mission, making it easy for anyone to quickly see how they change over time.

### Background

> Asteroids and comets orbit around the Sun. Nearby stars march across the sky as they orbit around the Galaxy. The Earth orbits the Sun too, causing objects near us to change their apparent positions. Watching for these motions help us discover new astronomical objects and also help measure the distances to these objects. For example, the dwarf planet Pluto was discovered when an astronomer compared two images of the sky taken at different times and recognized that one point of light had shifted between images.
>
> More recently, astronomers have mounted massive searches for nearby objects using this process with help from the public. Hundreds of thousands of volunteers have used this technique to discover asteroids, comets, stars and brown dwarfs—balls of gas too massive to be considered planets yet without enough mass to burn like stars. In fact, most of the known comets and brown dwarfs were discovered by volunteers in this manner through projects like backyardworlds.org.
>
> Since May 2025, NASA’s new SPHEREx mission has been returning unique data that could yield new discoveries. SPHEREx is mapping the whole sky once every six months in 102 bands of near-infrared light, making it uniquely sensitive to objects that are rich in hydrogen, water, carbon dioxide, carbon monoxide, and many other molecules. There will be too much data for any one person or even computer code to completely comprehend. There will be images of more than a billion objects - including brown dwarfs, quasars, comets, asteroids, stars, supernovae and galaxies - which often overlap or vary in brightness. We need your creative new tools to make the most of this treasure trove and help as many people as possible pitch in to make discoveries.

### Objectives

> Your challenge is to create a public-facing web tool to display images of the sky from the SPHEREx mission, making it easy for anyone to quickly see how they change over time. Users will enter the coordinates of a patch of sky (Right Ascension and declination). Your tool will display a series of images of that patch like a little video, making it easy to spot moving objects.
>
> Test your tool on Barnard’s Star, Epsilon Indi B (a pair of brown dwarfs orbiting a star), WISE 0855 (a fast-moving brown dwarf Right Ascension 08h55m10.831s, declination -7d14m42.53s), and variable stars RW Aurigae and R Draconis.

### Potential Considerations

> You may (but are not required to) consider the following:
>
> - New SPHEREx data is arriving fast! Make sure to design a tool that’s easy to update with the latest data releases.
> - Think creatively about how to display those 102 infrared bands so users can take advantage of them to make new discoveries! For example, it may make sense to separately add together all the data taken by each of the six detector arrays to improve the signal-to-noise in the images you display. Extra kudos if your tool can generate spectra on the fly.
> - It may help users discover moving objects if they have the options to add together or subtract images taken at different times.
> - Let users choose the field of view! Larger fields of view can make it possible to track faster-moving sources, at the cost of longer data transfer times.
> - Users could benefit from having the option to overlay astronomical data from other telescopes, such as the Gaia mission or the WISE mission.
> - If you make it possible to query your tool by including coordinates in the URL, users will be able to easily embed it in other websites and projects.
> - It can be useful to display metadata, like contamination flags.
> - Consider looking for publicly available tools that may help in handling astronomical data, like the Astrophy tools, and in displaying astronomical data, like the Aladin tool developed by the Strasbourg Astronomical Data Center (CDS).
> - For data and resources related to this challenge, refer to the Resources tab at the top of the page. More resources may be added before the hackathon begins.

## Tekong's Interpretation

The essential workflow is:

> SPHEREx images from different times → easy visual comparison → help people notice what changed.

The required outcome is an accessible comparison tool. The challenge does not require the team to discover Planet X, train an AI model, or build a fully automatic detection pipeline. Those capabilities may strengthen the project, but they are enhancements rather than the minimum solution.

## Conversation Context

The earlier [NASA Challenge conversation](chatgpt-conversation://6aa17a15-ba78-83ec-b93b-4cd52bbd4577) explored names beginning with “Pulau,” chose **Tekong** as a reference to Singapore's Pulau Tekong, and used **Space Tekong** for the app. It then returned to the challenge statement, requested a dark, star-filled, 16:9 Space Tekong banner, and developed an initial app proposal. The accessible export contains five turns and is a summary source, not a verbatim record. The banner result and a linked `Space_Tekong_Build_Plan.md` attachment were unavailable in that export; the repository's `banner.png` cannot be identified as that result from the export alone.

The initial proposal was a guided time explorer for people without astronomy experience: two or three curated regions, two dated observations per region, one usable wavelength, blink or side-by-side comparison, a timeline, source evidence, and marked, shareable views. Known-object overlays and automatic detection were proposed as later additions. Its suggested React, Vite, Tailwind, Aladin Lite, FastAPI, Python astronomy libraries, local files, SQLite, Docker Compose, and Coolify stack and four-person, 48-hour schedule were historical ideas, not current commitments. The conversation also raised event preparation rules without resolving them; that topic was later set outside this product plan.

## Current Product Direction

The general exploration interface is **Sky Viewer**; **Atlas** refers to the SPHEREx imagery and processing shown within it.

The [specifications](specs.md) define the current scope and implementation. The repository now has a persistent Sky Viewer, SPHEREx snapshot pipeline, database-backed catalog, and custom celestial-object controls. Jian Wei owns data processing, Aryan owns the viewer, and Dennise owns platform integration. The October 31, 2026 prototype should help a first-time visitor:

- Explore the reference sky and identify known stars, deep-sky objects, and constellations.
- Switch to SPHEREx Analysis, request a region and wavelength, and follow active jobs or open cached imagery from Regions.
- Move the date slider through cumulative images that retain the latest valid pixel available by each cutoff.
- Use the region timeline to inspect cumulative images by date; preserve source times, wavelengths, quality warnings, and provenance in scoped metadata APIs.
- Share the exact on-demand request and snapshot, camera, mode, and label visibility.
- Keep historical shared timelines within their committed generation, and process new work only with its recorded scientific version.
- Inspect known-object reference information without treating catalog labels as SPHEREx detections.

An earlier moving-object design used a region around main-belt asteroid 29 Amphitrite's August 5–11, 2026 QR3 visit. That processor and its comparison paths have been retired. [ADR 0022](adr/0022-moving-object-regions.md) preserves the historical design; [ADR 0044](adr/0044-retire-preprocessing-paths.md) records the retirement.

The web app runs on Cloudflare Workers. GitHub Actions remains available for deployment; the image-generation workflow was removed under [ADR 0037](adr/0037-remove-actions-image-pipeline.md). A pool of eight region/product slots within a ten-container application cap processes independent region requests, with excess work waiting in Postgres. The new metadata indexer and QR3 spectrum reader share that total cap. SPHEREx availability and discovery prefer live IRSA with Neon metadata fallback, while FITS image processing remains on demand; see [ADR 0082](adr/0082-s3-observation-index.md). See [ADR 0046](adr/0046-bounded-worker-pool.md). Private Neon bucket `main` stores immutable on-demand FITS and HiPS assets; inventoried obsolete production preprocessing products were removed. Earlier local weekly-comparison results are historical evidence. Five-way concurrency and the $20 monthly cost cap require separate verification.

Committed analysis tables share the `atlas_` prefix. The separate `spherex_` tables index public S3 observation metadata; they do not restore the retired preprocessed image catalog. Region, request, generation, source, and snapshot tables support the current flow. Production migration removed seven unused observation, mosaic, comparison, bookmark, retry, and discovery tables while retaining historical migration records. The earlier catalog rename preserved identities; [ADR 0044](adr/0044-retire-preprocessing-paths.md) retired the legacy product APIs, and [ADR 0053](adr/0053-retire-legacy-catalog.md) records the table cleanup.

The October 17 user-requested reset and subsequent repopulation and storage moves are historical rollout records. They do not establish the current production catalog state. The first production on-demand request reached Ready on November 11, 2026 at 00:06:48 Singapore time after processing 16 observations and publishing one snapshot with 24.56% valid-pixel coverage. Its cached snapshot and one-date timeline rendered in the production browser on November 13; see the [deployment record](deployment.md).

Automated candidates are an analysis aid, described below. Known-object identification is catalog reference information, and neither comparisons nor candidates confirm discoveries. Object markers are temporary and are not restored by shared URLs.

## Data Approach and Evidence

The local data path uses live IRSA discovery with Neon metadata fallback, anonymous public S3 FITS sections, retained cutouts and calibration evidence, native pixel wavelength/quality masks, latest-valid daily snapshots, and private HiPS layers. Catalog publication follows completed uploads. Wavelength varies across a SPHEREx image, so arbitrary exposures are not automatically comparable. Different processing versions of one exposure are not distinct observation dates, and predicted object positions are not detections. Earlier weekly mosaics and registered shared patches are historical; see [ADR 0044](adr/0044-retire-preprocessing-paths.md) and [the worker guide](../src-worker/README.md).

The Space Apps discussion recommends testing with a small set of real multi-epoch observations rather than treating simulated data as the real time series ([discussion 2165](https://github.com/nasa/spaceapps/discussions/2165)). The guidance on comparing epochs calls for WCS alignment, checking per-pixel wavelength and quality, and accounting for proper motion ([discussion 1847](https://github.com/nasa/spaceapps/discussions/1847)). Participants also reported intermittent SIA 502 responses ([discussion 2218](https://github.com/nasa/spaceapps/discussions/2218)) and TAP trouble alongside working SIA ([discussion 2183](https://github.com/nasa/spaceapps/discussions/2183)); these reports do not establish a general outage. The bounded source-key bootstrap in [ADR 0084](adr/0084-explicit-observation-source-bootstrap.md) keeps known metadata available during partial indexing without treating it as complete or preprocessing imagery. See also the official [SPHEREx data access](https://caltech-ipac.github.io/spherex-archive-documentation/spherex-data-access/) and [cutout tutorial](https://caltech-ipac.github.io/irsa-tutorials/spherex-cutouts/).

The original QR2 D1 seed pair near RA 270°, Dec +66.5607°, observed August 15, 2025 and April 15, 2026, remains historical input rather than the current atlas fixture. The [2025 source](https://irsa.ipac.caltech.edu/ibe/data/spherex/qr2/level2/2025W33_2C/l2b-v20-2025-267/1/level2_2025W33_2C_0253_1D1_spx_l2b-v20-2025-267.fits) and [2026 source](https://irsa.ipac.caltech.edu/ibe/data/spherex/qr2/level2/2026W16_1A/l2b-v24-2026-110/1/level2_2026W16_1A_0482_1D1_spx_l2b-v24-2026-110.fits) remain linked for provenance. Their visible motion was not established. The October 9 local bootstrap instead produced July 20/July 27, 2026 weekly comparisons from QR3 data, with 27.3% shared coverage at 0.910 µm and 25.9% at 0.931 µm. Neither result establishes motion.

## Success Criteria

A successful solution should:

- Display SPHEREx imagery in a public web interface.
- Let users move between dated cumulative snapshots of one real sky region at a comparable wavelength.
- Reproject onto a common sky grid and leave missing or invalid image areas transparent.
- Help a visitor understand the timeline and the limits of cumulative imagery in about two minutes; preserve source-observation evidence in the scoped API.
- Preserve exact on-demand request and snapshot revisions, camera, mode, and label visibility in shared URLs.
- Explain that visual changes do not establish motion or confirm discoveries.
- Keep the last good public catalog available when an on-demand processing job fails.

## Automated Candidates and Sensitivity

Users can explicitly search a loaded region for automated candidates (see [ADR 0093](adr/0093-on-demand-candidate-searches.md)). They are possible moving sources for investigation, never discoveries. Inspect Exposure Cutouts connects candidates to dated, sky-aligned observations with manual blink playback, wavelength labels, and transparent missing pixels ([ADR 0058](adr/0058-candidate-exposure-cutouts.md)). The detector needs three or more usable independent observation times at peak SNR 5 or more within one request of at most 31 days, plus supported motion after position-quality and detector-band checks. It can only find sources bright and mobile enough for that cadence; a distant, slow planet is outside that reach. The November 15 local [accuracy study](research/motion-candidate-accuracy.md) measures controlled real-image injections and stationary nulls, with improved source positions and recovery in one field. It does not establish survey completeness, real-sky purity, the five benchmark stars' proper motion/parallax, or undiscovered planets. Candidate scores are review rankings, not probabilities. See [ADR 0100](adr/0100-uncertainty-aware-motion-candidates.md).

## Open Questions

The technical work still needs to:

- Restore fresh archive discovery and demonstrate usable moving-object evidence. Verify production processing and playback after a coordinated version-11 rollout, plus five-way concurrency and recovery.
- Complete the two-minute user test and physical-device gesture checks.
- Assess calibration and quality behavior on further real examples, including the five target positions, without presenting candidate changes as confirmed discoveries.
- Measure processing, database, and storage costs within the monthly cap.

The earlier moving-example goal used October 20 local observations near predicted positions for 29 Amphitrite. Its processor and comparison routes are retired; that historical result is not a current publication commitment.

## Sources

- [Official Planet X and SPHEREx Challenge](https://www.spaceappschallenge.org/2026/challenges/planet-x-and-spherex/), published September 17, 2026.

Within a selected on-demand region, the map displays the latest valid SPHEREx image at each position, with a date slider for historical cumulative views. These maps mix exposure times and do not establish motion. Former pair APIs are retired. See [ADR 0020](adr/0020-latest-valid-atlas-snapshots.md) and [ADR 0044](adr/0044-retire-preprocessing-paths.md).

## Coverage-Aware Selection — November 14, 2026

The Regions → New Region form offers archive-matched dates and narrow presets and wider/custom wavelength ranges before processing. DR1 and QR3 wide/deep spectral images are searched together beginning with version 8, retaining the dated-exposure timeline. The last verified production baseline, commit `cf1723f`, deployed in [run 43619385895](https://github.com/dentolos19/tekong/actions/runs/43619385895) on November 15 at 01:07–01:09 Singapore time; Container version 17 reached 100%. A 01:14 production sample contained no version-8 generation, so successful fresh processing remains unverified. Version 9 and the later availability and cache-recovery changes are local and have not been deployed by this task. Metadata matches do not guarantee usable pixels or establish scientific completeness. See [ADR 0076](adr/0076-dr1-and-qr3-image-discovery.md) and [ADR 0077](adr/0077-coverage-aware-region-selection.md).

The current local Regions workflow combines New Region and All Regions, while a separate Analysis panel groups Compare Images, Brightness, Motion Candidates, and Spectral Imaging. Choose archive-matched observation dates and wavelength, select Load Region, then inspect region details, processing progress, published coverage, and timeline dates. Metadata matches do not guarantee usable pixels, and automated candidates still require investigation. The November 14 panel update is in the November 15 production baseline; subsequent date-default, retry, and cache-recovery changes remain local. See [the current specification](specs.md#region-request-guidance).

## Suggested Analysis Targets — November 14, 2026

Regions → New Region offers the five named testing targets below Coordinates Or Name: Barnard's Star, Epsilon Indi B, WISE 0855, RW Aurigae, and R Draconis. The suggestions appear in a single horizontal scrolling row without a visible label. The local shortcuts fill bundled field coordinates and tested width, wavelength, and dates, then perform the normal candidate-date lookup. Visitors explicitly select Load Region. The suggestion row is in the November 15 production baseline; bundled presets and the wide-view framing fix remain local.

The [November 14 local field run](development.md#five-suggested-target-fields--november-14-2026) published two real dated snapshots for each of the five fields. Accepted coverage remained partial, and the checked Barnard's Star and WISE 0855 positions were not covered. This demonstrates field imagery and timelines, not detections of all five targets or scientific completeness. Five workers operated concurrently locally; production concurrency and cost remain unverified.

A [November 15 local version-11 run](development.md#five-version-11-target-fields--november-15-2026) again published two real dated snapshots per field from an incomplete seeded index. The localhost browser displayed all five fields and switched each timeline between its two dates. Published field pixels are not proof that the named object is visible, and the runs do not establish target motion or full archive coverage. This work has not been deployed.

## Integrated Overlays And Spectrum — November 14, 2026

The app combines Gaia/AllWISE overlays and a separate QR3 position spectrum with the DR1/QR3 imagery workflow. Catalog positions are reference information; contamination flags are cautions, not SPHEREx detections. Spectrum coverage can be absent even when DR1 imagery exists, and its points mix exposure dates. These features are in the November 15 production baseline, which is not a complete five-object detection demonstration. Current scope and limits are in the [spectrum specification](specs.md#on-demand-spectrum) and [overlay specification](specs.md#catalog-overlays-and-contamination-flags).

## Local Comparison And Preview — November 15, 2026

Local version 9 prepares up to 12 individual exposures spread across the request inventory's time baseline, with exact shown times and checkpointed counts where available. The viewer distinguishes those exposures from cumulative daily snapshots. Compatible published snapshots from separate requests can be compared across their separate date windows, and comparison and Gaia/WISE overlay choices are shareable. The getting-started example opens existing field imagery without claiming a detected target. These post-baseline changes have not been deployed by this task; they do not establish common pixel coverage, motion, or scientific completeness. See [ADR 0079](adr/0079-baseline-spanning-exposure-previews.md), [ADR 0080](adr/0080-compatible-cross-request-comparison.md), and [the product specification](specs.md).

## Navigator Opportunities — November 15, 2026

The [Navigator answer in discussion 2217](https://github.com/nasa/spaceapps/discussions/2217) emphasizes accessible time and multi-band exploration. The local implementation adds qualitative individual-exposure addition/difference and DR1/QR3 position spectra with a wavelength-matched time view, complementing existing blink/fade, benchmark targets, custom regions, shareable URLs, and Gaia/WISE overlays. Share on the viewing-region card and the Analysis tabs make those paths easier to find.

The scientific boundaries remain visible: cumulative dates are not independent epochs; display arithmetic is not calibrated subtraction; similar wavelength measurements do not by themselves prove variability; catalog positions are not propagated to observation dates; and the available subset is not a guaranteed simultaneous 102-channel spectrum. On-demand official DR1 cube browsing, false-color RGB, and calibrated subtraction between individual independent exposures are implemented locally as separate scientific products. The cube is a time-mixed release product, and subtraction selects one checked exposure per period. Calibrated epoch stacks and validated target-motion or variability detections remain further work. See [the Navigator specification](specs.md#navigator-feature-coverage--november-15-2026) and the [scientific-product contract](specs.md#on-demand-scientific-products). These additions have not been deployed by this task.

## Guided Visitor Flows - November 15, 2026

Local optional walkthroughs support the public-facing goal by guiding visitors through Free Exploration and SPHEREx Analysis one real action at a time. A cached-results path reaches existing observations quickly; a new-analysis path explains region, wavelength, dates, submission, and shared progress. Missing data can be skipped without inventing success or triggering processing. See [the walkthrough specification](specs.md#guided-mode-walkthroughs).

The November 15 local panel simplification uses short controls and expandable scientific notes, with region-locked geometry and manual numbered timeline dates, with Escape and Share on the viewing-region card. Guided tours follow the reorganized controls. See [ADR 0092](adr/0092-region-analysis-controls.md); this UI change has not been deployed.

Candidate searches are explicit, on-demand jobs for the selected published region, separate from imagery loading and spectral products. Default broader fields and wavelength ranges plus multi-date archive matches improve starting conditions, but coverage, three usable independent exposures, and actual motion are never guaranteed. A completed empty search and an unsearched or skipped field remain distinct. See [ADR 0093](adr/0093-on-demand-candidate-searches.md).

## Production-Only Fresh Start — November 15, 2026

Tekong retains on-demand region imagery, independent candidate searches, spectral products, and both guided tours. Deployment previews and historical storage/candidate adapters are retired. The authorized data reset removes cached imagery and the observation index; visitors begin with Load Region and explicit analysis actions, with empty-data guidance where evidence is unavailable. See [ADR 0094](adr/0094-production-only-deployments.md) and [ADR 0095](adr/0095-retire-historical-data-adapters.md).
