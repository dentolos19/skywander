# Space Tekong specifications

## Goal and scope

Help a first-time visitor explore the sky, compare real SPHEREx observations, and understand what a possible change does and does not show within two minutes. The October 31, 2026 prototype target remains a public, usable comparison with source evidence. A comparison without visible motion qualifies when described honestly.

The [challenge context](challenge.md) records the broader problem. These specifications describe the current implementation. [ADR 0020](adr/0020-latest-valid-atlas-snapshots.md) defines the current cumulative map; [ADR 0008](adr/0008-weekly-sky-map.md) defines retained weekly comparisons; [ADR 0007](adr/0007-automated-sky-catalog.md) defines the retained observation catalog. They replace the original Cloudflare Container and uploaded-manifest proposal.

ADRs explain what approach we chose and why. This specification describes how that approach works and how to implement and verify changes through behavior, components, interfaces, data flow, and acceptance checks. Label future implementation plans explicitly so they remain distinct from existing behavior.

## Atlas viewer

Implementation identifiers use Atlas terminology: feature modules live in `src/lib/atlas/`, components use `Atlas` names, and CSS/DOM identifiers use `atlas-`. Existing URLs, observation keys, standard HiPS names, and historical records follow the [compatibility exceptions](standards.md#atlas-naming). Pipeline diagnostics and temporary work paths use atlas names without changing processing identities or database schema.

- Open in Free Exploration on a persistent Aladin Lite 3.8.2 ICRS map with a static DSS2 Color reference background. Pan, zoom, grid, search, identification, and label layers remain usable without a SPHEREx catalog.
- Switch between Free Exploration and SPHEREx Analysis from the main menu without changing the camera. Exploration hides SPHEREx snapshots, analysis controls, snapshot evidence, and the timeline, and skips or cancels snapshot requests. Returning to analysis retains the cutoff.
- Keep search beside the menu. Put Layers at the bottom-left and Analysis beside it only in SPHEREx Analysis. Analysis opens region bookmarks and wavelength controls. A region changes the camera while preserving the snapshot and wavelength.
- Keep Identify Object and grid in the display controls, with snapshot evidence available in analysis mode. Reset and zoom sit at the bottom-right. Use custom accessible controls, opaque panel backgrounds, and scrollable evidence. Hide the native reticle and corner logo; retain Aladin credits and license links.
- View cumulative snapshots within the configured 3° northern atlas at `0.910um` or `0.931um`. The slider selects published observation days and defaults to the newest date. Keep a persistent brightness scale across snapshot dates.
- Display the newest valid SPHEREx pixel available through the selected snapshot cutoff. Preserve older pixels underneath newer invalid areas. Do not draw coverage outlines or colored fills. Full-sky reference imagery does not imply full-sky SPHEREx coverage.
- Explain snapshot cutoff, exact source observation times, wavelength ranges, quality warnings, coverage, and source evidence in the details panel. Viewport coverage is approximate and calculated only while that panel is open.
- Keep the reference map navigable when catalog or snapshot imagery requests fail. Offer retry and an explicit unavailable state. Reuse loaded layers when returning to the same snapshot.
- About opens a separate dialog with app, Team Tekong, competition, source, and attribution information.

## Celestial objects

- Show up to eight bundled catalog suggestions while typing. Support click, tap, arrow keys, Enter, and Escape. Match names, Messier/NGC identifiers, and constellation abbreviations without case, accent, or catalog-spacing differences. Suggestions remain available when their layers are hidden.
- Resolve all 88 constellation names and three-letter IAU abbreviations locally, including Serpens Caput/Cauda and Corona Austrina. Frame the selected constellation without changing label visibility. Other submitted names use CDS Sesame.
- Identify the nearest SIMBAD object around a clicked position, or the map center with Enter while Identify Object is active. Use a 15-screen-pixel radius capped at 1°. Escape cancels lookup and closes object details.
- Let visible map labels open details without moving the camera. Ignore pan and pinch gestures and hidden or overlapping labels. Give the active Identify Object tool priority over label selection.
- Offer a master label toggle and independent Stars, Galaxies, Nebulae, Star Clusters, Supernova Remnants, Asterisms, Star Clouds, Double Stars, and Constellations toggles. Constellations controls both names and connecting figures. Labels follow the camera and avoid overlap; constellation and deep-sky labels take priority over stars.
- Use the bundled, pinned d3-celestial catalog and retain its BSD notice. The catalog covers named stars through magnitude 6, Messier and other bright objects, and all 88 constellations. It is not a complete object catalog.
- Show catalog facts, coordinates, magnitude when available, and source links in a themed details panel. Load Wikipedia summaries and up to four article images on demand. Keep the title and close control visible in scrollable mobile panels. Missing descriptions or images leave catalog facts usable.

Known-object labels and lookups provide reference information. They do not detect objects or motion in weekly SPHEREx images. Automatic change detection and candidate ranking remain outside scope.

### Detection and comparison status

Implement [ADR 0001](adr/0001-no-automated-detection-for-october.md) with `candidates: []` in the retained observation manifest. JPL predictions stored with [moving-object frames](#moving-object-regions) are known-object references, not candidates. The [track viewer's](#moving-object-track-viewer) changes view subtracts a median of published previews in the browser; it is a visualization and produces no candidates. An observation comparison's `valid` status describes suitability; a weekly comparison's `ready` status describes publication. Neither reports measured motion. The historical `no_visible_motion` field was a placeholder, not a detector result.

### Object exploration modules and validation

Implement [ADR 0009](adr/0009-custom-celestial-object-exploration.md) through `src/components/atlas-map.tsx` and `src/components/atlas-object-details.tsx`. Keep bundled coordinates and categories in `src/lib/atlas/labels.ts`, constellation names and figures in `constellations.ts`, suggestion matching in `suggestions.ts`, CDS Sesame/SIMBAD lookups in `objects.ts`, and Wikipedia enrichment in `object-info.ts`, all under `src/lib/atlas/`.

- Pin d3-celestial data to commit `7e720a3de062059d4c5400a379146a601d9010e0` and retain `public/licenses/celestial-BSD-3-Clause.txt`. Serpens has separate Caput/Cauda label positions.
- Use `label-layout.ts` for overlap avoidance and text hit targets. Hidden or overlapping labels cannot open details, and active identification takes priority. Preserve click/tap selection without treating pan or pinch as a label selection.
- Persist the nine categories through `labels`. Expand legacy `objects` into galaxies plus the six former Other categories, and `other` into those six categories. Object selection and open panels remain temporary state.
- Validate external JSON with Effect Schema. Bound object lookups to 15 seconds and Wikipedia requests to 5 seconds. Omit trace headers on cross-origin requests and abort when the selected object changes or closes. Omit unrelated or disambiguation articles; retain catalog facts when enrichment fails.
- Keep descriptions, captions, source links, and up to four gallery images in the shared shadcn Scroll Area. Constrain its viewport to the desktop and mobile panel height limits, keep the themed vertical scrollbar visible when content overflows, and prevent scroll chaining to the map. Keep the title and close control visible while scrolling. Verify that wheel and keyboard scrolling reach the footer links without a second native scrollbar.

Verify categories and legacy links in [label tests](../tests/labels.test.js), framing in [constellation tests](../tests/constellations.test.js), matching in [suggestion tests](../tests/suggestions.test.js), hit targets in [layout tests](../tests/label-layout.test.js), and provider validation/failure handling in [lookup](../tests/objects.test.js) and [enrichment tests](../tests/object-info.test.js). Browser checks must cover keyboard, touch-sized layouts, scrolling, hidden labels, and selection priority.

On October 15, 2026, local headless Chromium checks at 1280×800 and 390×844 verified the themed object-panel scrollbar, wheel and keyboard scrolling, sticky title and close button, footer access, panel bounds, and Escape focus restoration. Article and image responses used test fixtures. Physical-device touch and production rollout were not checked.

## Latest Valid Atlas Snapshots

Implement [ADR 0020](adr/0020-latest-valid-atlas-snapshots.md). The map uses one cumulative snapshot rather than a weekly pair. Default to the newest published snapshot at the selected wavelength. A discrete shadcn Slider selects observation days in ascending order; pointer dragging previews the date and commits the image change on release. Keyboard and touch use the same slider. Region navigation preserves the selected snapshot and wavelength. Wavelength changes choose the latest snapshot at or before the current cutoff. No earlier snapshot means reference imagery and an explicit empty state.

For each day with accepted contributions, select the newest accepted processing revision of each exposure and apply source fragments in exact observation-time order. Replace a pixel only when the source image is finite, its inverse-variance weight is positive, and its observation time is newer. Preserve earlier valid pixels at all other positions. Keep calibrated image, variance weight, validity, spectral maps, and an `OBSERVED_AT` plane of UTC Unix seconds in `aligned.fits`. A cutoff never includes a later source. Publish no day at or after the earliest discovered but unassessed source day. Late revisions create new immutable IDs for affected daily snapshots.

Store snapshots in Drizzle-managed `atlas_snapshots`, with schema export `atlasSnapshot` and index `atlas_snapshot_catalog_idx`, indexed by atlas version, wavelength, and cutoff. Store immutable keys in private bucket `atlas` under `<atlas-version>/snapshots/<snapshot-id>/aligned.fits` and `a/` HiPS resources. Single-layer HiPS reuse the existing orientation, sparse transparent tiles, overview, and coverage formats. Derive a persistent brightness scale from the first snapshot and reuse it for later revisions. Use the existing session lock and upload-before-row ordering. Interrupted uploads or database inserts preserve previous published snapshots. Reuse the latest unchanged aligned snapshot as an incremental checkpoint.

The map catalog includes `snapshots` with ID, wavelength, observation cutoff, and atlas coverage. `/api/sky/snapshots/<id>` returns one authenticated-proxy layer URL, source timestamps, brightness and spectral evidence, and coverage. `/api/sky/tiles/<id>/<resource>` validates UUID, resource path, object prefix, and publication allowlist before reading private storage. Missing sparse tiles are transparent; unpublished resources are unavailable. URLs retain `snapshot`, `freq`, camera state, mode, and labels. Explicit old snapshot revisions stay addressable after catalog updates. The retained observation and weekly APIs remain available; the map removes week selectors, A/B buttons, blinking, and coverage polygons.

Verify latest-pixel replacement, retained holes, no future inputs, monotonic coverage, historical selection, same-day pending sources, shared brightness, checkpoints, late revisions, idempotency, upload/database failure recovery, immutable/private resource validation, and slider navigation without resetting the camera. No test or UI may claim complete coverage where no valid source exists.

## Shared URLs and interfaces

| Interface                                           | Contract                                                                                                                                                                                                               |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Map URL                                             | `mode`, `snapshot`, `freq`, `ra`, `dec`, and `fov` restore mode, exact snapshot, wavelength, and camera. Camera updates do not reload the map. Omitted mode defaults to exploration.                                   |
| Label URL                                           | `labels` stores enabled categories. `labels=` hides all. Legacy `objects` enables galaxies plus the six former Other categories; `other` enables those six categories.                                                 |
| `/api/sky/map/catalog`                              | Bookmarks, wavelengths, cumulative snapshot summaries, retained weekly comparisons, and moving-object track summaries.                                                                                                 |
| `/api/sky/snapshots/<snapshot-id>`                  | Cumulative latest-valid image, cutoff, source timestamps, coverage, and one layer URL.                                                                                                                                 |
| `/api/sky/tiles/<snapshot-id>/<resource>`           | Validated immutable snapshot resources through authenticated private storage.                                                                                                                                          |
| `/api/sky/map/<comparison-id>`                      | Exact weekly pair, layer roots, calibration, shared coverage, registration, warnings, and source exposure evidence.                                                                                                    |
| `/api/sky/hips/<comparison-id>/<a-or-b>/<resource>` | Validated published resources from private storage. Immutable assets have one-year caching; valid tile requests outside coverage return transparent pixels.                                                            |
| Track URL                                           | `/track` with `region`, `freq`, `grid`, and `frame` restores one moving-object group and its selected exposure. Empty values are ignored.                                                                              |
| `/api/sky/track`                                    | Up to 100 preferred frames of one moving-object group in exposure order, with JPL predictions, coverage, registration, and provenance.                                                                                 |
| Explicit `frameA` and `frameB`                      | Retained individual-observation viewer and `/api/sky/groups`, `/api/sky/observations`, `/api/sky/manifest`, and `/api/sky/frames/<dataset-uuid>`. Selection must use different observation times on a compatible grid. |

Shared snapshot, comparison, and dataset IDs remain immutable when later source revisions are published. Object details and markers are temporary UI state; the current URL does not persist a user-created marker.

## Data pipeline

```text
IRSA SIA discovery → deduplicated QR3 source revisions → anonymous public S3 FITS and verified cache
    → native wavelength and quality masks → cumulative latest-valid snapshots and retained weekly mosaics
    → sparse HiPS layers → private Neon assets → Postgres catalog
```

Python modules and configuration live in `scripts/`; Python and viewer tests live in `tests/`. The default `scripts/run.py` builds the atlas, then processes [moving-object regions](#moving-object-regions). `--observations` retains the individual-observation path for every region, and `--region <id>` processes only the named regions without the atlas. [The pipeline guide](../scripts/README.md) defines detailed thresholds, products, cache behavior, and commands.

1. Discover the complete configured history through bounded IRSA SIA queries, splitting overflow responses. Deduplicate detector-aware source revisions and skip committed assessments. Each run assesses at most 100 new distinct atlas revisions across wavelengths. Repeat capped runs to resolve deferred inputs.
2. Validate public source locations and read anonymous FITS sections from `nasa-irsa-spherex` in `us-east-1`. Crop locally, preserve native calibration tables and quality flags, and verify cached cutouts by content hash. Keep temporary files and the 2 GiB cache under `.tmp/`.
3. Evaluate native spectral WCS at individual pixels and mask unusable calibration, quality, variance, and wavelength samples. Reproject calibrated MJy/sr data onto the fixed 6.2-arcsecond TAN grid. Preserve holes instead of filling rejected coverage.
4. Build inverse-variance mosaics for completed Monday-to-Monday UTC weeks after all discovered inputs have been assessed. Incomplete, deferred, or transiently failed weeks stay unpublished. Preserve exact exposure timestamps separately from week boundaries.
5. Compare successive available weeks with gaps allowed. Accept 256-pixel registration patches with at least 64 shared valid pixels, at least 90% valid pixels among jointly observed pixels, measurable structure, and residual shift at most 0.5 native pixels. Render matching sparse HiPS PNG layers at orders 3–6 with shared alpha masks, persistent first/99th-percentile brightness limits, and a linear stretch; the October 18 revert removed the asinh stretch. Existing persisted scales remain in use for their compatible atlas versions.
6. Hold a session advisory lock while publishing. Python ingestion converts Neon pooled hosts to direct endpoints and sends an idle-session heartbeat every 30 seconds. Losing the session fails the run rather than reconnecting without the lock.
7. Upload required immutable assets before committing catalog rows. Late releases create new revisions and retain prior shared links. Transient failures remain retryable and preserve ready comparisons. The pipeline publishes no manifest JSON or public catalog pointer.

The default atlas view publishes cumulative daily snapshots before retained weekly comparisons, as specified above. Snapshot-specific residual registration is not certified. Geometric alignment does not guarantee identical wavelength at every pixel. The current thresholds support visualization, and zodiacal-light backgrounds are not subtracted. Never describe a ready comparison as a confirmed moving-object result.

### Observation catalog and source contracts

Implement [ADR 0007](adr/0007-automated-sky-catalog.md) through `scripts/run.py --observations` and the retained `atlas_observations` table. Configurations without an atlas also use this path. Each region/wavelength configuration has a fixed TAN grid and a processing fingerprint. Dataset UUIDs include that compatible identity, detector-aware source identity, processing revision, and pipeline version. `PIPELINE_VERSION` in `scripts/config.py` is currently `4`, separating the corrected mask interpolation from earlier assessments.

- Validate SIA `cloud_access` against the source archive path. Allow only `nasa-irsa-spherex` in `us-east-1` under `qr3/level2/`, using a fixed public endpoint independent of private storage credentials. Crop anonymous FITS sections locally and preserve all extensions, QR3 calibration tables, and sliced native celestial/spectral WCS.
- Evaluate the native `W` spectral WCS in `scripts/wavelength.py`. Remove celestial SIP distortion before constructing spectral WCS, while retaining it for spatial coordinates. Check the target wavelength before acquiring observation image pixels. Atlas processing instead selects individual contributing pixels.
- Exclude quality-bad pixels while retaining the informational `SOURCE` flag. In `scripts/align.py`, normalize bilinear interpolation by valid-pixel weights and propagate validity with nearest-neighbor projection. Preserve holes instead of spreading missing values into valid neighbors.
- Require at least 90% usable output and common valid registration coverage, measurable stationary structure, and residual shift at most 0.5 output pixels. Persist the first accepted observation as the registration reference and the first accepted batch's first/99th-percentile linear brightness limits. Keep spectral ranges and background warnings in evidence.
- Record rejected revisions with reasons and no viewer assets. Retry transient failures. Preserve all published revisions while default selection prefers the newest accepted revision of each exposure. Upload source FITS, aligned FITS, and a content-hashed PNG before committing the dataset row.
- Store private object keys in the catalog and stream previews through `/api/sky/frames/<dataset-uuid>`. Generate the selected manifest from database rows. Scope Worker database clients to their queries/requests; exclude credentials and private storage URLs from responses.

Retained dataset assets in bucket `main` use observation dates in UTC:

```text
sky/YYYY-MM-DD/<dataset-uuid>/<wavelength-group>/source.fits
sky/YYYY-MM-DD/<dataset-uuid>/<wavelength-group>/aligned.fits
sky/YYYY-MM-DD/<dataset-uuid>/<wavelength-group>/preview-<sha256>.png
```

Cache completed source cutouts and SHA-256 hashes in `.tmp/atlas-cache/`. Keys include source identity, detector, upstream revision/URL, geometry, collection, pixel scale, and pipeline version. Verify size and hash on hits; discard corrupt or incomplete entries. Protect reads, writes, and least-recently-used eviction with a filesystem lock (`fcntl` on Linux and macOS, `msvcrt` byte-range locking on Windows) and cap FITS retention at 2 GiB. Read local FITS files without memory mapping so Windows can replace and delete them after processing. Restore/save only public cutouts and hashes in GitHub Actions. Rerun complete discovery to find late releases rather than caching search results.

Verify native calibration tables, rotated cutouts, validity interpolation, persistent reference/brightness settings, compatible pair selection, late releases, retries, publication failures, and rerun idempotency in [pipeline tests](../tests/test_pipeline.py) and [viewer catalog tests](../tests/atlas.test.js). [Cache tests](../tests/test_cache.py) cover reuse, identity changes, corruption, incomplete downloads, and eviction. [Effect tests](../tests/effect.test.js) cover resource cleanup and response validation. See [the operational guide](../scripts/README.md) for full configuration and commands.

### Moving-object regions

Implement [ADR 0022](adr/0022-moving-object-regions.md) in `scripts/moving_objects.py`, `scripts/known_objects.py`, `scripts/config.py`, and `scripts/run.py`. Moving-object frames are retained observations: they use `atlas_observations`, the `sky/` keys in bucket `main`, and the existing observation APIs.

- **Configuration:** A `[[regions]]` entry opts in with boolean `moving_objects = true`; the atlas cannot. Its wavelength groups may span up to 1.5 µm within 0.75–5.1 µm, so a group can cover a whole detector band. Other limits match the observation path, including at most 1° per side. Moving-object fingerprints add the 25% coverage, 10% overlap, and V 19 prediction rules; other regions keep their existing grid IDs.
- **Runs:** The default run processes the atlas first, then moving-object regions in a separate work directory under the same 100-source cap per pipeline. Their counts appear as `frames_<count>`. Frame failures and deferrals also add to `failed` and `deferred`, and frame publications or rejections count as catch-up progress. `--region <id>` (repeatable) runs only the named regions without the atlas, for local work on one region.
- **Selection:** Discovery, public-source validation, cutouts, calibration, and the 10% quality-bad limit match the observation path. The region center must have a spectral WCS value inside the group and lie inside the cutout. Any detector whose center wavelength qualifies contributes a frame.
- **Quality mask:** Mask the standard quality-bad bits except `OVERFLOW` (bit 1) and `OUTLIER` (bit 19), and record the mask as `processing.quality_bad_mask`. On real Amphitrite exposures these bits covered the asteroid's core: `OVERFLOW` marks at least 5% nonlinearity in bright sources, and `OUTLIER` flagged up to 13 of 25 pixels around the moving object. Cosmic-ray `TRANSIENT` and every other bad bit stay masked.
- **Acceptance:** Require at least 25% valid region coverage after masking and reprojection. Register each frame against the combined coverage of the group's published frames, in observation order, plus frames already accepted in this batch. Require at least 10% jointly valid pixels, measurable structure, and residual shift at most 0.5 output pixels. Without a published frame, the widest exposure anchors the group and supplies `reference_id`. Frames that do not yet overlap accepted coverage are retried in the same batch, then deferred and counted rather than rejected. Unmeasurable or misregistered frames receive rejected rows.
- **Evidence:** Each frame records `quality.valid_fraction`, `quality.registration_reference = "accepted-coverage"`, a warning that uncovered sky is transparent, and a warning that `OVERFLOW` and `OUTLIER` pixels are kept. The first/99th-percentile brightness scale persists from the first accepted batch, as for other observations.
- **Predictions:** Before uploading each accepted frame, request `https://ssd-api.jpl.nasa.gov/sb_ident.api` version 1.1 with a two-pass search and `vmag-lim=19`. Use the Julian date of `DATE-AVG`, or `DATE-OBS` plus half of `XPOSURE`. Pass `X_SC`, `Y_SC`, `Z_SC`, `VX_SC`, `VY_SC`, and `VZ_SC` as `xobs` when both state systems are `GEOCENTER`; otherwise use Earth's center (`0,0,0`). Search 1.5 times the region's half-width, widening the RA half-width by the cosine of the field's outer declination. Retry timeouts, connection errors, 429, and 5xx responses three times. Bound responses to 16 MiB, and reject other versions or rows that do not match their fields. Treat `no matching records` as an empty result.
- **Prediction contract:** Store `metadata.known_objects` as `{source, observer: "spacecraft" | "geocenter", predicted_at, vmag_limit, objects}`. Each object has `name`, ICRS `ra` and `dec` in degrees, zero-based output-grid `x` and `y` with the origin at the lower-left pixel (matching the preview), `vmag`, nullable `ra_rate_arcsec_h` and `dec_rate_arcsec_h`, and `covered`, which is true when the nearest output pixel holds valid data in that frame. Keep only objects inside the grid, ordered by magnitude. A prediction with `covered: false` lies in sky the exposure did not observe; never point at it as visible. Append the warning that positions are JPL predictions, not SPHEREx detections. Rates include the spacecraft's orbital parallax motion; use per-frame positions to draw tracks.
- **Failures:** A failed prediction, render, upload, or row insert leaves the frame unpublished and retryable. If the anchor of a new group fails, defer the rest of its batch.

`/api/sky/track` exposes `known_objects`, and the [track viewer](#moving-object-track-viewer) presents the frames, predictions, and paths. Explicit `frameA`/`frameB` links still compare two moving-object frames. Every view labels predictions as known objects rather than detections.

Verify configuration limits, unchanged legacy fingerprints, prediction parsing and requests, coverage flags, retained `OVERFLOW`/`OUTLIER` pixels, partial-coverage acceptance, bridging and deferral, misregistration rejection, retryable lookup failures, routing, `--region`, and catch-up counts in [moving-object tests](../tests/test_known_objects.py). Real-data validation is recorded in [development notes](development.md#moving-object-region-validation-october-20-2026).

### Moving-object track viewer

Implement [ADR 0023](adr/0023-moving-object-track-viewer.md) in `src/lib/atlas/track.ts`, `src/lib/atlas/catalog.server.ts`, `src/routes/api/sky/track.ts`, `src/routes/track.tsx`, and `src/components/atlas-track-viewer.tsx`. The track reads the retained observation catalog and adds no table, migration, or pipeline step.

- **Groups:** A published row with `metadata.known_objects` is a moving-object frame. `getAtlasTracks` summarizes each region/wavelength/grid group from its preferred revisions as `region`, `name`, `freq`, `grid`, frame `count`, `first_observed_at`, `last_observed_at`, and the region's `ra`, `dec`, and `size_deg`. The map catalog returns these as `tracks`. The SPHEREx Analysis panel lists them under Moving Objects, with a button that frames the region on the map.
- **Frames:** `getAtlasTrack` selects the first summary matching the optional `region`, `freq`, and `grid`, then returns the newest accepted revision of each exposure in observation order. It returns at most 100 frames and warns when it truncates. Frames must share the majority's grid, brightness scale, and `reference_id`; others are hidden with a warning. Each frame has its preview URL, exact `obs_date`, `predicted_at`, `observer`, wavelength, bandwidth, `valid_fraction`, `registration_offset_pixels`, processing revision, `source_id`, FITS URL, warnings, and `known_objects`. Responses validate with Effect Schema and omit storage keys. Unknown or empty groups return 404, and malformed predictions return 502.
- **Page:** `/track` accepts `region`, `freq`, `grid`, and `frame` and drops empty values. It fits the whole region in the viewport and preloads every preview. A slider, previous/next buttons, playback at 1, 2, or 4 frames per second, and keyboard controls move between exposures: arrows pan, `+`/`-` zoom, `,`/`.` step, and Space plays or pauses. Playback stops when an image fails or reduced motion turns on, and it skips hidden tabs. While paused, the page writes the selected frame to `frame`.
- **Predictions:** Draw each known object's predicted path through all frames and a ring at its position in the current frame, labelled "(predicted)". Rings are solid where `covered` is true and dashed where the exposure has no valid pixel. Convert lower-left output pixels to preview coordinates at pixel centers, and size overlays in screen pixels at every zoom. Object cards show the V magnitude, how many frames place the prediction in observed sky, the current-frame status, predicted travel computed from the first and last positions, a Center action, and a JPL Small-Body Database link. Visitors can hide predictions.
- **Changes view:** After every preview loads, compute the per-pixel median of the gray channel over frames that observed each pixel, requiring at least three samples. Show the current frame's brightness above that median on black. Leave pixels transparent where the frame or median has no valid value. Label the view as a visualization with its wavelength-residual caveat; it creates no flags or candidates.
- **Close-ups:** For the selected object, a filmstrip shows a 32-pixel (about 3.3′) crop centered on its predicted position in every frame that contains it, cut from the loaded previews. The object stays centered while the stars shift. Tiles without valid pixels at the prediction say "No data", the current frame is outlined, and selecting a tile selects its frame. Close-ups start hidden on phone-width screens and can be toggled.
- **Then and now:** For the selected object in the current frame, show three crops of the same patch: the nearest-in-time other frame that observed at least 90% of it while the object was predicted more than one crop width away or outside the field, the current frame, and the brightness added between them. Frames without valid pixels at the prediction, or without such a reference, say so instead.
- **Identify:** Identify Object converts a clicked position, or the center with Enter, from screen to output pixels and then to ICRS through the grid's TAN projection, and queries SIMBAD within 15 screen pixels, capped at 1°. Escape cancels. When the position is near a predicted ring, the result notes that SIMBAD lists fixed objects and may name a background star. A tap near a ring without the tool selects that object.
- **Map:** In SPHEREx Analysis, the atlas map fetches each listed track and draws its region outline, each known object's predicted path, and a labelled marker at the brightest object's last predicted position. Selecting the marker opens its track. The overlays hide in Free Exploration, and a failed track request leaves the map usable.
- **Evidence:** The details panel shows the frame number, exact time, time since the first frame, wavelength, bandwidth, region coverage, registration residual, processing revision, prediction observer, source ID, original FITS link, quality and prediction notes, and the prediction source and magnitude limit.

Verify summaries, ordering, evidence, calibration filtering, truncation, missing groups, malformed predictions, path grouping, travel, coordinate conversion, pixel-to-sky conversion against a pipeline prediction, before/after reference selection, track queries, JPL links, the median and changes images, and URL validation in [track tests](../tests/track.test.js). [Map tests](../tests/map.test.js) cover the catalog's `tracks`. Browser checks cover loading, playback, stepping, keyboard control, hiding predictions, the changes view, close-ups, then and now, identification, Center, `frame` restoration, the Analysis link and map button, the map marker, and phone-width layout. Local validation is recorded in [development notes](development.md#moving-object-track-validation-october-23-2026).

### Weekly atlas and HiPS contracts

These retained comparison contracts support the existing APIs. The current map follows the [snapshot contract](#latest-valid-atlas-snapshots).

Implement [ADR 0008](adr/0008-weekly-sky-map.md) through `scripts/atlas.py`, `scripts/atlas_run.py`, and `scripts/hips.py`. Configure a 3° TAN footprint centered at RA 270°, Dec 66.5607°, with 6.2 arcseconds per native pixel. Keep atlas processing compatible with the retained observation configuration. `ATLAS_VERSION`, geometry, collection, and wavelength settings define the atlas identity.

- Exclude the current week and a partial configured boundary week. Publish only completed Monday-to-Monday UTC weeks whose discovered revisions have all been assessed. The 100-source cap is shared across wavelengths; deferred or transiently failed inputs prevent publication of their week.
- Accumulate calibrated MJy/sr contributions with inverse-variance weights, including bilinear interpolation variance. Losslessly compressed FITS retain validity, observed support, contribution counts, wavelength, bandwidth, and WCS. Store exact exposure times and source revisions separately from week boundaries.
- Compare successive available weeks with gaps allowed. Use 256-pixel native-grid patches, at least 64 shared valid pixels, at least 90% valid coverage among jointly observed pixels, measurable structure, and residual at most 0.5 native pixels. Rejected patches add no comparison coverage.
- Persist the first accepted pair's first/99th-percentile brightness scale per atlas version and wavelength. Prebuild A/B layers with identical shared validity masks. Export 512-pixel PNG tiles at orders 3–6, an order-3 Allsky overview, HiPS properties, a coarse tile MOC, and detailed coverage metadata. Alpha masks define actual validity; the MOC summarizes tiles conservatively.
- Rotate the nested HEALPix grid into FITS tile orientation and reverse FITS rows, producing a transposed nested index array. Apply the same orientation to parent tiles. Include `TILE_ENCODING_VERSION` from `scripts/hips.py` in comparison IDs so corrected exports do not overwrite calibrated mosaics or earlier comparison assets.
- Use additive `atlas_sources`, `atlas_mosaics`, `atlas_comparisons`, and `atlas_bookmarks` tables. Serialize publication per atlas version with an advisory lock. Deduplicate revisions of the same exposure, retain old deterministic revisions, and commit only after required uploads succeed.

Store these atlas keys in bucket `atlas`, separately from retained `sky/` and `spherex/` products in `main`:

```text
<version>/sources/<assessment-id>/source.fits
<version>/sources/<assessment-id>/<wavelength>/fragment.fits
<version>/weeks/<mosaic-id>/<wavelength>/mosaic.fits
<version>/comparisons/<comparison-id>/<a-or-b>/properties
<version>/comparisons/<comparison-id>/<a-or-b>/Moc.fits
<version>/comparisons/<comparison-id>/<a-or-b>/coverage.json
<version>/comparisons/<comparison-id>/<a-or-b>/Norder3/Allsky.png
<version>/comparisons/<comparison-id>/<a-or-b>/Norder<3-to-6>/Dir<directory>/Npix<pixel>.png
```

Load Aladin only after browser mount. Start at RA 270°, Dec 66.5607°, field of view 3.6°; bookmarks frame 0.6°. Check and preload both comparison pyramids before blinking, render progressive HiPS levels, and reuse loaded layers when returning to the same pair. Decode the coverage mask once per comparison. Run independent catalog queries concurrently and update camera URLs/approximate viewport coverage after a 100 ms pause in movement. Calculate viewport coverage only while comparison details are visible. Keep navigation usable through missing catalog data or imagery. Hide the native logo and reticle while retaining About credits and evidence-panel license/source links.

Verify week boundaries, pixel wavelength masks, weighted mosaics, registration rejection, deduplication, late revisions, HiPS orientation, and storage/database failures in [atlas tests](../tests/test_atlas.py). Verify resource paths, masks, URLs, and published comparisons in [map tests](../tests/map.test.js). Browser checks cover bookmarks, longitude wrapping, polar navigation, both wavelengths, image readiness, blink, static gaps, mode switching, retry, keyboard, mobile layout, and retained observation links.

Implementation references include the [Aladin API](https://aladin.cds.unistra.fr/AladinLite/doc/API/), [HiPS recommendation](https://www.ivoa.net/documents/HiPS/20170519/REC-HIPS-1.0-20170519.pdf), and [SPHEREx QR3 overview](https://irsa.ipac.caltech.edu/data/SPHEREx/docs/overview_qr.html).

### Atlas table names

Implement [ADR 0014](adr/0014-atlas-table-names.md) through the [rename migration](../migrations/20261017083935_renamed_atlas_tables/migration.sql), Drizzle schema, Python SQL, and TypeScript catalog queries. Rename `sky` to `atlas_observations`, `sky_bookmarks` to `atlas_bookmarks`, `sky_mosaics` to `atlas_mosaics`, and `sky_comparisons` to `atlas_comparisons`. Keep `atlas_sources` unchanged. An observation row describes an assessed source revision, including rejected revisions without image products.

Use `ALTER TABLE ... RENAME` and rename the explicitly named indexes and check constraints. Preserve table identities, rows, timestamps, metadata, foreign keys, primary keys, and uniqueness rules. Preserve existing migration history. No reprocessing, ID changes, object moves, public API renames, or compatibility views are required. Schema exports use `atlasObservation`, `atlasBookmark`, `atlasMosaic`, and `atlasComparison`.

Verify a populated pre-migration schema in an isolated local transaction. Compare row content and table, index, and constraint identities before and after migration, confirm comparison joins still resolve, and roll back the fixture. Run ingestion integration tests against the renamed schema. Pause production ingestion and coordinate migration with Worker deployment in one maintenance window, since older versions query the old names. The deployment workflow still deploys before migrating; do not assume that ordering eliminates the brief schema/application mismatch.

### Atlas storage buckets

Implement dedicated buckets from [ADR 0013](adr/0013-dedicated-atlas-bucket.md) and strict routing from [ADR 0016](adr/0016-strict-storage-buckets.md) in `scripts/publish.py`, `src/lib/atlas/manifest.server.ts`, and `compose.yml`. Implement the root key layout from [ADR 0017](adr/0017-root-atlas-keys.md). Atlas keys start with the 24-character version and read and write exclusively to private Neon bucket `atlas`; retained `sky/` observation keys use `main`. Local S3Mock initializes both buckets, and both clients use path-style SigV4 with the existing AWS settings.

Never fall back to another bucket, including on HTTP 404. Keep the existing missing-object response, stream size bound, cancellation, timeouts, and transient retries. Neither rows nor browser responses contain credentials or provider URLs. Upload all required products before committing catalog visibility as before. The root layout changes stored object keys without changing dataset identities, processing versions, or public URLs. Validate comparison prefixes as `<24 lowercase hex characters>/comparisons/<comparison UUID>` and require the UUID to match its row.

Verify routing, missing assets, and error propagation in [Python pipeline tests](../tests/test_pipeline.py) and [reader tests](../tests/storage.test.js). [Atlas integration tests](../tests/test_atlas.py) place an atlas key in `main`, require an atlas read to fail, then publish it to `atlas` and verify the read succeeds. Keep publication failure recovery checks against local Postgres/S3Mock.

To migrate an existing bucket, stop ingestion and hold each atlas version's existing publication lock. Copy `atlas/<version>/…` to `<version>/…`, reject conflicting destination contents, and verify size and ETag before changing references. Update source `metadata.source_key`, accepted group `metadata.groups.*.key`, mosaic `object_key`, and comparison `object_prefix` in one database transaction. Preserve upstream metadata, IDs, timestamps, and other fields. Delete original objects only after all copies and references verify. Coordinate the updated reader and pipeline rollout before restarting ingestion; old code would recreate the removed folder.

For an explicitly requested remote data reset, stop active ingestion, clear application tables together without dropping schema or migration history, remove all visible objects from both buckets, and verify zero row/object counts. Preserve bucket definitions and credentials. A reset does not prevent future push/manual ingestion or establish physical erasure of provider-retained history.

### Publication sessions and failure handling

Implement [ADR 0010](adr/0010-session-bound-pipeline-publication.md) in `scripts/database.py`. For Python ingestion only, convert a Neon `-pooler` hostname to the corresponding direct hostname while preserving credentials and connection parameters. Leave direct Neon and other hosts unchanged. Use one autocommit session with dictionary rows.

Run `SELECT 1` every 30 seconds only when the session is idle. Leave active transactions and rollback to the processing thread. Stop the heartbeat when processing exits. On connection loss, close the session and propagate the failure without reconnecting. Skip advisory unlock queries on a closed connection so cleanup preserves the original error. A new run resumes from committed assessments.

Verify hostname conversion and preserved parameters, idle heartbeat cleanup, active-transaction handling, and original-error propagation in [database tests](../tests/test_database.py). Local integration checks exercise idle-session expiry, lock exclusivity, and terminated sessions. The October 11 production workflow verified source assessment without a session failure. That successful batch does not establish weekly publication; inspect the backlog and ready-comparison counts separately.

### Combined release workflow

Implement [ADR 0015](adr/0015-combined-release-workflow.md) in `.github/workflows/deploy.yml` with separate `deploy` and `generate` jobs. Remove the former `pipeline.yml`. Pushes to `main` and normal manual runs deploy, migrate, and then ingest. Remove the scheduled trigger per [ADR 0018](adr/0018-event-driven-ingestion.md). Every `main` push and manual dispatch includes ingestion. Only manual boolean `generate=true` runs skip deployment. Ingestion needs deployment and runs when its result is success or skipped, unless the workflow is canceled. A deployment failure blocks ingestion.

Keep both jobs in `Production`, with Cloudflare credentials scoped to deployment. Use `${{ github.workflow }}-${{ github.ref_name }}` and `cancel-in-progress: true` per [ADR 0021](adr/0021-branch-workflow-concurrency.md). A newer run cancels the active release or ingestion run on the same branch. The default queue allows a newer pending run to replace an older pending run. Keep public-source-only caching, locked Python execution, migration ordering, and omitted custom timeouts. Cache naming follows the Atlas naming contract. Both jobs restore Bun downloads before dependency installation using OS, architecture, and the `bun.lock` hash, with an OS/architecture fallback for reusable packages. Always run frozen installation and its hooks. Keep uv caching enabled. Each ingestion attempt restores the latest OS-compatible source snapshot and saves completed cutouts under its unique run/attempt key, including after processing failure, before dispatching catch-up. Canceled runs skip cache saving. Interrupted uploads may leave unreferenced objects, while previously committed catalog rows remain available. Resume ingestion from its committed assessments. A pipeline failure leaves an earlier successful deployment intact.

In `Justfile`, guard Compose startup and teardown with `CI=true`. Make local migration and test recipes depend on Compose alongside the existing development and generation dependencies. Avoid starting Docker for installation, builds, or lint/type checks. Verify local and CI behavior with stub commands in [workflow tests](../tests/test_workflow.py), including both startup and teardown.

### Automatic ingestion catch-up

Implement [ADR 0011](adr/0011-automatic-pipeline-catch-up.md) in `scripts/run.py`, `scripts/atlas_run.py`, and `.github/workflows/deploy.yml`, with the workflow consolidation in [ADR 0015](adr/0015-combined-release-workflow.md).

- Keep complete discovery and at most 100 new distinct source revisions per run, shared across wavelengths. Accepted and rejected assessments both count as progress. Deferred inputs block only their affected weeks; do not lower validation thresholds or publish incomplete weeks.
- Report each eligible week's assessed/required revisions and pending count before mosaic construction. Count `weeks_complete`, `weeks_pending`, and `comparisons_ready` for the current atlas version. The ready count includes prior publications, unlike `published`, which counts newly published comparisons.
- Write returned counts to `.tmp/atlas-summary.json` and GitHub's job summary. Emit `catchup=true` through the pipeline step output only when `failed=0`, `deferred>0`, and the batch committed at least one assessment. Empty results, a drained backlog, failures, and no progress stop continuation. A drained backlog with no ready comparison gets an explicit unsuitable/unavailable message.
- After all steps succeed and source-cache saving finishes, dispatch `deploy.yml` on the same branch with `generate=true` using `GH_TOKEN` from `github.token` and Actions write permission. A new run can cancel active Production release work through its workflow-and-branch group. New pending runs on the same branch may replace older pending runs under the workflow's default queue. Omit custom workflow timeouts per [ADR 0012](adr/0012-workflow-timeouts.md); failed dispatch fails the job and leaves committed products intact.
- Cancel active ingestion to stop catch-up, including any already queued run. Start a new manual run to resume. Every continuation repeats discovery and skips committed assessments, including rejected revisions, so late releases remain discoverable.

Verify continuation decisions for progress, rejected-only batches, failures, no progress, empty discovery, and ready-catalog reruns in [workflow tests](../tests/test_workflow.py). Verify incomplete-week blocking, incremental completion, publication, and idempotency against local Postgres/S3Mock in [atlas tests](../tests/test_atlas.py). On October 12, 2026, live automatic dispatch and publication passed in Production: [run 38193182529](https://github.com/dentolos19/tekong/actions/runs/38193182529) published comparisons at both wavelengths. Asset, API, shared-mask, and headless browser blink checks passed. Full backlog completion remains separate from these verified comparisons.

## System and operations

| Part                                                            | Responsibility                                                                                                            |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| TanStack Start, React, TypeScript, Effect 4, Cloudflare Workers | Custom atlas viewer, validated catalog APIs, private asset streaming, and shareable URLs.                                 |
| Python scientific stack and GitHub Actions                      | Discovery, FITS calibration, mosaics, registration, rendering, and publication.                                           |
| Postgres                                                        | Retained `atlas_observations` datasets plus `atlas_sources`, `atlas_mosaics`, `atlas_comparisons`, and `atlas_bookmarks`. |
| Private Neon buckets `atlas` and `main`, S3Mock locally         | Atlas FITS/HiPS assets in `atlas`; retained individual observations in `main`.                                            |

The combined workflow runs ingestion after every `main` push/manual deployment, or without deployment on manual `generate=true` runs. It has no scheduled trigger. It automatically catches up deferred source assessments as specified above. The separate ingestion job installs locked dependencies, migrates before processing, restores and saves public cutout caches, and groups runs by workflow and branch, canceling an active run when a newer run starts on the same branch. A green capped run may have deferred inputs or publish no new comparison; inspect `comparisons_ready` for viewer readiness.

The deployment job runs on `main` pushes or normal manual dispatch. `just deploy` validates and uploads all five server settings as Cloudflare secrets, then deploys the Worker. That job applies migrations afterward. Direct `just deploy` does not migrate or run ingestion. Database and storage credentials never enter browser code or catalog responses.

Snapshot production readiness requires the new schema, published snapshot assets, and the updated Worker in production. Retained weekly readiness still requires two completed weeks with accepted shared coverage. Verify those separately; local publication does not populate production. Measure processing, database, and storage usage against the team's $20 monthly cap.

## Team ownership

| Owner                             | Deliverable                                                                                                                              |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Jian Wei, data pipeline           | Discover and assess sources; preserve calibration and provenance; build repeatable weekly and observation products.                      |
| Aryan, viewer                     | Map navigation, object exploration, analysis controls, blink, evidence, responsive layout, and shared views.                             |
| Dennise, platform and integration | Worker deployment, Postgres migrations, private S3-compatible storage, GitHub Actions ingestion, failure recovery, and cost measurement. |

All three review the end-to-end flow. Keep a usable comparison and its provenance complete before expanding sky coverage or adding detection.

## Acceptance and remaining validation

- A first-time visitor can switch to analysis, compare dates, explain the limitations, and open source evidence in about two minutes.
- Both layers use compatible wavelengths, shared masks, consistent brightness, and measured registration. Missing pixels remain transparent.
- Shared URLs restore exact comparison revisions, camera, mode, and label visibility after new publication. Explicit observation links still work.
- Search, label selection, object details, layer toggles, analysis controls, and map navigation work with keyboard and phone-sized layouts. Changing to reduced motion stops active blinking and camera animation.
- Failed discovery, storage, database, or image loading preserves published evidence and allows recovery. A lost publication session fails safely.
- Production rollout, physical-device gestures, live provider availability, broader real-data coverage, scientific threshold calibration, and the monthly cost cap require their own verification. The two-minute user test remains open. A moving example is validated locally (29 Amphitrite in 12 frames on October 20, 2026). Local catalog publication and the track viewer were validated on October 23, 2026; production publication and presentation remain open.

The October 9 local bootstrap assessed 419 QR3 revisions for July 20–August 3, 2026, producing four mosaics and July 20/July 27 comparisons at both wavelengths. Each pair retained 49 registered patches. Shared coverage was 27.3% and 25.9%, and a rerun skipped all 419 assessments and produced no duplicates. Recorded browser checks covered bookmarks, both wavelengths, A/B switching, active-tab blink, evidence, blocked-image recovery, phone-sized layout, keyboard, reduced motion, and polar navigation. Physical-device gestures remain unverified. These are recorded local results, not a production rollout claim. See [the pipeline guide](../scripts/README.md#automation-and-rollout) for dated validation notes, including the October 11 database-session and object-control checks.

## Historical implementation notes

These details preserve the implementation descriptions from superseded ADRs 0002–0006. They are historical records, not current setup instructions or claims that the old code still exists. Current contracts are defined above and in [the pipeline guide](../scripts/README.md). No historical scientific measurements or cost estimates were reverified during this documentation revision.

### Historical source and publication behavior

- [ADR 0002](adr/0002-fits-fetched-on-demand-from-irsa.md) described fetching raw FITS over IRSA HTTP and discarding them after processing rather than retaining them in R2. The original full-file estimate was 71 MB. Current ingestion preserves source evidence and caches cutouts; that historical retention rule no longer applies.
- [ADR 0003](adr/0003-python-pipeline-separate-from-web-app.md) placed Python processing under `scripts/`, used root `pyproject.toml` and uv dependencies, proposed a Cloudflare Container, and defined a JSON manifest as the runtime contract. It named Python dataclasses in `scripts/manifest.py` and TypeScript types in `src/lib/manifest.ts`. The retired Python manifest module is no longer part of the implementation.
- The original preview identity contract used `{r2_base}/{frame_id}/preview.png`. Preview references were intended to stay stable across reruns and catalog updates. Current datasets use content-hashed assets and app-owned streaming endpoints instead.
- [ADR 0004](adr/0004-r2-for-pipeline-outputs.md) described `boto3` uploads through an S3-compatible API, R2 in production and S3Mock locally, previews at `spherex/<frame-id>/preview.png`, and a mutable catalog at `spherex/catalog/manifest.json`. It called `publish_run(preview_paths, out_path, frame_ids)` from the processing runner after rendering.
- Its local defaults were `AWS_ENDPOINT_URL_S3=http://127.0.0.1:9090`, `AWS_ACCESS_KEY_ID=tekong`, `AWS_SECRET_ACCESS_KEY=tekong`, and `AWS_REGION=us-east-1`. It described public preview URLs, `just start` before `just pipeline`, and a warning/`file://` fallback on unreachable storage. Those commands and fallback are retired. Current publication fails on upload errors, and private assets become visible only through published catalog rows.
- The original publication plan uploaded artifacts before updating the manifest pointer and allowed unreferenced partial uploads. The historical cost plan covered R2 plus Container CPU under the $20 cap and required benchmarking before scheduling. Current workflow and budget validation are described under [system and operations](#system-and-operations).

### Historical calibration and alignment

- [ADR 0005](adr/0005-wcs-wave-interpolation-for-wavelength.md) described bilinear interpolation of a 9×9 WCS-WAVE control-point grid containing pixel coordinates, wavelength, and bandwidth. `scripts/wavelength.py` supplied a target-position value that the runner recorded in each frame's manifest before alignment and rendering.
- It described wavelength differences greater than 0.005 µm as incompatible, estimated interpolation accuracy at a few nanometers, and reported seed-pair values of 0.9100 and 0.9103 µm. Those are historical statements, not current native-WCS accuracy guarantees. The original pipeline inspection also found warning-only handling of incompatibility. Current configured wavelength bounds and rejection behavior replace that prototype path.
- [ADR 0006](adr/0006-wcs-reprojection-for-alignment.md) described `reproject_interp`, a target-centered TAN grid at about 6.2 arcseconds per pixel, equal output array shapes/WCS, and NaN pixels outside source footprints. It described phase cross-correlation on sigma-clipped, mean-subtracted inputs, a warning above one pixel, and a proposed warning for nonzero FINAST astrometry flags.
- Its seed-pair residual was recorded as 0.00 arcseconds. That result does not establish exact geometric registration or scientific equivalence. The retained observation implementation now normalizes valid interpolation weights, uses shared validity and median-subtracted inputs for subpixel registration, and rejects unsuitable residuals rather than relying on a warning. Atlas comparisons apply registration to shared patches.

Local snapshot validation on October 15, 2026 is recorded in [development notes](development.md#snapshot-validation-october-17-2026). Production snapshot rollout remains unverified.
