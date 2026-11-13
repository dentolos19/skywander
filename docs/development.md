# Local Development

## On-Demand Region Controls

The November 9 [SPHEREx integration plan](on-demand-spherex-plan.md) adds an Analysis form for bounded sky-region requests and background progress, a public Regions directory for active, failed/canceled, and cached work, and a Cached Regions footprint toggle within Layers. These features appear only in SPHEREx Analysis and require no account. The user chose the existing private `atlas` bucket and accepts multi-minute uncached jobs. The changes are implemented locally; production deployment remains pending.

The changes retain the all-sky reference view and both projections. On-demand request and generation URLs remain supported; legacy fixed-field snapshot and comparison routes are retired. The user selected Cloudflare Containers for the Python worker. Apply the additive `20261109102048_on_demand_regions` and `20261109120257_canceled_region_jobs` migrations with `just migrate` before using the request APIs. No deployed endpoint is claimed by this update.

The local Cloudflare configuration defines a pool of up to five `basic` Containers, `tekong-worker`, behind fixed Durable Object slots. Each container handles one region at a time and listens internally on port 8080; excess jobs wait in Postgres. Each receives the existing database and private-storage secrets. Supervisors wake capacity for eligible work, stop idle containers immediately, and continue supervising healthy busy or claimable work without a fixed queue-lifetime cutoff. Failed wake RPCs try unused pool slots, up to five; startup or health failures stop after three consecutive failures. See [ADR 0049](adr/0049-active-worker-supervision.md). A bounded alarm can wake an idle slot for lease recovery; the two-minute inactivity timeout is a fallback. Work may require an explicit retry if supervision stops. Docker Desktop loopback service addresses are rewritten to `host.docker.internal` for the container. The five-container pool is implemented locally; five-way pool operation, hosted processing, and production deployment remain unverified. See [ADR 0038](adr/0038-cloudflare-region-worker.md) and [ADR 0046](adr/0046-bounded-worker-pool.md).

When present, the Cloudflare runtime CA at `/etc/cloudflare/certs/cloudflare-containers-ca.crt` is added to the worker's temporary trust bundle alongside system certificates. If local network inspection requires an additional trusted public gateway CA, place its PEM certificate at the ignored path `.tmp/gateway-local-ca.crt` before starting `cf dev`, including through `just start`. Development configuration reads it at startup and forwards it to the container as `ATLAS_DEV_CA_PEM`, including after a container restart. Production configuration does not declare or forward that binding, and `.tmp` is excluded from the image. Keep private keys out of the file and certificate verification enabled. See [ADR 0045](adr/0045-development-container-ca.md).

For local queue processing, `just worker` drains queued requests and exits; `just worker-once` handles at most one. Each starts Compose without tearing it down, so run `just decompose` afterward when the services are no longer needed. These commands use the database and storage settings from the selected environment file.

The trusted development server build bypasses rolling attempt and wake quotas. Each request still has its source, byte, time, and three-attempt limits. Production retains the rolling quotas and supplies a reset time when one is reached; a request cannot enable the development bypass. See [ADR 0043](adr/0043-region-quota-scope-and-reset.md).

Current work bounds are 1,000 distinct source revisions, 8 GiB read, 2 GiB uploaded across retries, and 30 minutes per attempt. In Regions, select a limited request and open Analysis to Retry with its frozen inventory and remaining allowance, or Refresh for fresh discovery and a reset allowance. Existing limited rows do not automatically restart when the worker image changes. Retry under an unchanged exhausted cap can stop again. See [ADR 0047](adr/0047-region-work-budgets.md).

On November 9, 2026, the rebuilt local Cloudflare dev container resumed the previously limited 1° request `3de3a75a-c546-46d2-adf3-0b6ff8478191` at RA 267.854438°, Dec 65.57842°, July 20–21, 2026. It retained its 14 completed assessments, finished all 16, and published two timeline snapshots using local Postgres and S3Mock. Cumulative input was 626,288,030 bytes and output was 195,628,531 bytes. The local viewer displayed Ready and the timeline. Production resource use and rollout remain unverified. The longer 0.3° request `b3eabba9-a128-42e8-b711-863e4bf67dbb` at RA 262.182166°, Dec 68.990856°, July 20–August 2, also finished all 130 observations and published seven snapshots. It resumed after the local Compose services were stopped and restored; cumulative input was 1,145,189,174 bytes and output was 96,206,356 bytes. These are local container results against Postgres/S3Mock, not hosted Cloudflare capacity measurements.

## Local Setup

The fixed-field CLI, its configuration, moving-object processor, and legacy observation/comparison routes are retired under [ADR 0044](adr/0044-retire-preprocessing-paths.md). The GitHub Actions image-generation workflow is removed locally and was disabled remotely on November 9, 2026. Retained historical database rows and bucket objects are not deleted.

```sh
cp .env.template .env
just install
just compose
just migrate
just start
```

Run `just compose` to start Postgres and S3Mock. Run `just decompose` to stop them. `just start`, `just migrate`, and `just test` start services before their work and stop them after successful completion. `just worker` and `just worker-once` start services without automatically stopping them. When `CI=true`, Compose startup and teardown skip Docker and commands use their configured endpoints. Builds, dependency installation, and lint/type checks do not start services.

The October 17 local setup fix changed both Compose guards to `CI != true`. The regression check passed all 18 local/CI recipe cases, and an actual `just setup` started healthy services, applied local migrations successfully, and completed teardown.

Copy `.env.template` to `.env` for local connection settings. Development `.env` uses Postgres at `127.0.0.1:5433` and the local S3 API at `http://127.0.0.1:9090`; S3Mock requires path-style requests. The separate `.env.production` selects the Neon environment. Confirm the chosen environment before migrations or worker processing because both write to the configured services.

On-demand atlas reads and writes use the private `atlas` bucket, with version-rooted keys. Local S3Mock initializes `atlas` and `main`. Historical `sky/` objects in `main` and earlier atlas assets remain stored, but their retired app routes no longer serve them. Do not fall back between buckets. See [the storage contract](specs.md#atlas-storage-buckets).

Define tables in `src/lib/database/schema.ts`, then run `bun run db:generate` to write SQL migrations to `migrations/`. Run `just migrate` to apply them to the local database. `Database` in `src/lib/database/database.server.ts` provides the Drizzle connection through an Effect service. `query(statement, schema)` closes each connection on success, failure, or interruption and validates returned rows with Effect Schema.

On-demand requests use `atlas_regions`, `atlas_region_requests`, `atlas_region_generations`, `atlas_sources`, and `atlas_snapshots`. Earlier observation, bookmark, mosaic, comparison, retry, and discovery tables and migration history remain in the schema for data preservation; no legacy app endpoint reads them as a preprocessed catalog. See [ADR 0044](adr/0044-retire-preprocessing-paths.md).

The TypeScript application uses Effect 4. API routes run catalog and storage Effects through `atlasRuntime`; React hooks cancel their Effects on cleanup. Browser requests use Effect HttpClient, and request parameters, database rows, and JSON responses use Effect Schema. Python processing remains in the existing scientific stack. Read `node_modules/effect/AGENTS.md` before changing Effect code.

Atlas Viewer uses Aladin Lite 3.8.2 and a static DSS2 Color reference background for its default map. It remains navigable with an empty catalog. Apply migrations before requesting SPHEREx data; the worker processes and caches each selected field on demand. The preprocessed observation-pair viewer and its fixed-group controls have been removed; see [ADR 0041](adr/0041-retire-preprocessed-viewer.md).

Frontend feature modules live in `src/lib/atlas/`, with `AtlasMap`, `AtlasMenu`, `AtlasObjectDetails`, and region controls. Types, Effect services, CSS classes, and diagnostics follow the same naming. Current on-demand routes retain the `/api/sky/` prefix; retired observation and comparison URLs no longer serve images. See [naming rules and exceptions](standards.md#atlas-naming).

October 17 local terminology validation passed 75 viewer tests, 46 Python tests with `ATLAS_INTEGRATION=1`, lint/type checks, and the production build. Headless Chromium verified the renamed map container, grid control, search suggestions, and styled About dialog without JavaScript errors. External survey tile readiness was not asserted. Drizzle reported no schema changes. This rename has not been deployed.

Discovery uses IRSA SIA, and FITS pixels come from anonymous public S3 reads. On-demand requests use the worker described in the [pipeline guide](../src-worker/README.md#on-demand-worker). Downloads and temporary artifacts belong under `.tmp/`.

Camera movements update shareable URLs without reloading. Root-page `frameA`/`frameB` values are ignored, so old frame links open the atlas without loading preprocessed comparisons. On-demand snapshots remain shareable by request and snapshot IDs.

## Viewer controls

In Free Exploration, open **Library** beside **Layers** to browse known objects by category, with counts, name/catalog-alias search, and 12 image cards per page. Choose **View in Atlas** to close Library, center/frame the object, and open its details. Hidden label layers do not hide Library entries. The nine categories reuse the bundled catalog; Constellations lists all 88 once each. Switching to SPHEREx Analysis removes Library and its panel.

Library images are color DSS reference sky fields from the [STScI JPG cutout service](https://outerspace.stsci.edu/spaces/MASTDATA/pages/176435492/Photographic+Sky+Surveys), with DSS/STScI source credits. Images load lazily at 320px and remain optional: a failed preview keeps the object action usable. Fields are 0.2° for stars and double stars, 1° for other objects without a size, or the known framing capped at 20°. Constellation previews show the central sky field without constellation figures; opening one still frames the whole figure. This curated Library is not a complete celestial catalog and does not represent SPHEREx coverage. The change is implemented locally; production rollout is pending. See [ADR 0048](adr/0048-library-sky-previews.md).

New map visits start fully zoomed out at 360° in an Aitoff all-sky projection. Use Menu → Projection to choose All-Sky (Oval) or Spherical (Circle). The circle shows one hemisphere at a time and supports 0.01°–180° zoom; the oval shows the whole sky and supports 0.01°–360°. Switching keeps the center and narrower zoom where possible; fully zoomed-out views stay at the new projection's maximum. Reset keeps the selected projection and returns to its widest view at the initial center.

The main menu switches between Free Exploration, the default, and SPHEREx Analysis without moving the camera. Only SPHEREx Analysis shows the region request form, Cached Regions, processing status, region outlines, imagery, and the timeline. Free Exploration cancels region selection and skips or cancels SPHEREx viewer requests while background container jobs continue. Returning to analysis restores the selected request and cutoff. The fixed DSS2 Color background uses the direct MAST mirror URL `https://stpubdata.s3.us-east-1.amazonaws.com/mast/skybackgrounds/DSSColor`. See [ADR 0029](adr/0029-dss2-mast-mirror.md).

Search sits beside the menu. Layers sits at the bottom-left and opens upward; in SPHEREx Analysis its Cached Regions checkbox highlights published footprints. Analysis and Regions appear beside Layers only in SPHEREx Analysis. Analysis opens the region request form; Regions opens the shared processing, failed/canceled, and cache directory. Layers, Library, Analysis, and Regions share the toolbar’s left edge rather than each button’s position, with a maximum panel width of 384px, a header and close button, and scrolling constrained to the viewport. Analysis groups region geometry, UTC observation dates, and wavelength, with a readable request-status summary. Regions shows Processing first and Cached imagery next, including each region’s date count; expand the initially collapsed Failed / Canceled section for its history and recovery actions. Identify Object shares the display controls with grid. Reset and zoom sit at the bottom-right.

Use **Analysis** → **Pick On Map** and click or tap the sky, or focus the map and press Enter. Escape cancels selection. **Use Current View** copies the map center and field of view (up to 1°). The **Coordinates or Name** field accepts decimal or sexagesimal coordinates or an object name. Enter RA and Dec directly if preferred, then set a width from 0.05° to 1°, an inclusive UTC date range of at most 31 days, and one wavelength. The defaults are 0.3°, July 23, 2026, and 0.910 µm. Once the inputs are valid, the form shows the number of matching public photos and a usual time range, or says the region is already loaded. Select **Load Region** to reuse an exact cached request or start background processing. The status displays progress or an empty, failure, or limit state, identifying which work limit was reached. Retry eligible failed, canceled, or limited requests, or Refresh when fresh discovery and a reset allowance are needed.

**Regions** shows active background requests under Processing, published on-demand requests under Cached, and recent failed/limited/canceled work under the expandable Failed / Canceled section. The shared list refreshes in analysis mode without requiring an account. Select a processing or failed/canceled entry to frame it and follow its status, or select a cached entry to load its imagery and timeline. Opening a request from the form or this list centers the camera on its coordinates and sets the field of view to twice its width, at least 0.1°. Passive status updates do not move the camera. Cancel an active job from its Processing entry or the selected Analysis panel; cancellation stops this shared work for everyone but retains any previous published imagery. Retry eligible failed, canceled, or limited work, or Refresh when a fresh inventory and allowance are needed. A refreshing request can appear in both Processing and Cached because its last good imagery remains available. **Layers** → **Cached Regions** toggles published requested-footprint highlights independently of the directory panel. Actual valid-pixel coverage may be smaller. Legacy products are not automatically added to this list. Source-observation evidence and snapshot metadata remain available through the [scoped APIs](specs.md#shared-urls-and-interfaces); there is no separate viewer details drawer or viewport-coverage estimator.

SPHEREx Analysis shows cumulative latest-valid imagery. The timeline is hidden until the selected request has published snapshots. The date slider starts at the newest snapshot for that request and moves through days with published observations. Each outlined dot represents an available date in that request. The responsive timeline is up to 32rem wide and appears directly over the map, with small centered date labels and no card, large heading, or bottom caption. Every date stays labeled; when the dates need more room, scroll the timeline horizontally. Dragging from any date dot and keyboard selection use the same slider, and the selected date scrolls into view. Dot titles and the slider retain full dates. At widths of 1152px and below, it moves above the bottom toolbar. Each pixel uses its newest valid source through that cutoff, retaining older pixels where newer exposures have holes; pixels can therefore come from different observation times. This is not a single exposure or a motion comparison. Weekly selectors and A/B blink controls are removed. Unobserved areas show DSS2. The native reticle and corner logo remain hidden, and About retains scientific context, source links, and library credits.

Map URLs store `mode`, `region`, `request`, `snapshot`, `freq`, `ra`, `dec`, `fov`, `projection`, and `labels`. They restore the exact published snapshot, request, camera, projection, and enabled label categories. `projection=AIT` selects the oval and `projection=SIN` selects the circle; omitted projection defaults to `AIT`, and `fov` is capped at that projection's maximum. Search markers, open object details, and grid visibility are temporary UI state. Legacy frame-pair parameters no longer activate another viewer.

## Search and object details

Search shows up to eight matching catalog suggestions as you type. Each suggestion identifies its category. Select with a click or tap, or use the arrow keys and Enter; Escape closes suggestions. Names, Messier and NGC identifiers, and constellation abbreviations are matched without case, accent, or catalog-spacing differences. Suggestions use bundled coordinates and remain available regardless of visible layers. Submitting another name retains the CDS Sesame lookup.

Full constellation names and three-letter IAU abbreviations resolve locally from the bundled catalog. Searches center and frame the constellation figure without changing label visibility. Both displayed Serpens regions and the alternate Corona Austrina spelling are accepted. Identify Object queries the nearest SIMBAD catalog object within 15 screen pixels, capped at 1°, and shows its name, type, ICRS coordinates, and source link. Click a position or press Enter to identify the map center; Escape cancels lookup and closes the object panel. Click or tap a visible map label to open details without moving the camera. Hit targets cover the label text, exclude hidden and overlapping labels, and ignore pan and pinch gestures. The Identify Object tool retains priority while active. Catalog identification is reference information, not a detection in SPHEREx imagery.

Object details use the shared shadcn Scroll Area in a themed panel at the right of the map, constrained between the header and zoom controls. The scrollbar matches the app theme, and the panel stays within its viewport height limit. The title and close control remain visible while scrolling. Wikipedia summaries and up to four article images load on demand with source links, captions, and gallery controls. Astronomy articles are selected by catalog identifier or constellation/star title; disambiguation and unrelated articles are omitted. Requests are schema-validated, omit trace headers for CORS, time out, and abort when the object changes or closes. Missing descriptions, galleries, or broken images leave the catalog facts usable. Facts include catalog ID or IAU abbreviation, apparent magnitude when available, and sky coordinates.

## Label layers

The custom Layers menu toggles Stars, Galaxies, Nebulae, Star Clusters, Supernova Remnants, Asterisms, Star Clouds, Double Stars, and Constellations independently or together. Clusters include open and globular clusters; nebulae include star-forming regions, emission, reflection, and planetary nebulae. Legacy `labels=other` links enable all six former Other Celestial Objects categories; `labels=objects` enables those categories plus galaxies. New links store each category separately; `labels=` hides all. The Constellations option controls both names and lines connecting their stars. Visibility is stored in the shareable `labels` URL parameter. Bundled d3-celestial data at commit `7e720a3de062059d4c5400a379146a601d9010e0` covers named stars through magnitude 6, the Messier catalog, additional bright objects, and all 88 constellations. Serpens has separate Caput and Cauda label positions. Labels follow the camera and omit overlapping names. Constellation and deep-sky labels take priority over stars, with brighter objects appearing first within each category. The lines show constellation figures rather than official region boundaries. The BSD notice is available in `public/licenses/celestial-BSD-3-Clause.txt`.

## Checks and deployment

Run `just test` for the TypeScript suites. Run `uv run python -m unittest discover -s tests -v` for Python and synthetic FITS tests. For local S3Mock/Postgres failure and publication checks, run `just migrate`, then `just compose`, then `ATLAS_INTEGRATION=1 uv run --env-file .env python -m unittest discover -s tests -v`. `bun test tests/*.test.ts` runs the TypeScript suites directly using a shared test Database layer, including resource cleanup, cancellation, HTTP response validation, and error handling. Complete `just check` and `just build` before rollout. `just check` can rewrite files. See [the pipeline documentation](../src-worker/README.md) for products, source caching, interfaces, and rollout.

### Region Request Guidance, November 10, 2026

Validated on local Windows 11 with `bun run dev`, local Postgres from the timing runs, and live IRSA. `cf dev` refuses containers on Windows, so the container export was removed from `cloudflare.config.ts` in the working tree only (never committed); region processing was not exercised.

- The app's IRSA count matched the worker's discovered count in all seven timing runs (20, 20, 23, 69, 19, 78, 20).
- `/api/sky/region-estimate` returned `cached: true` for regions already processed locally, 0 photos for WISE 0855 (0.3°, August 1–7), and 400 for a 2° width. A direct count for R Draconis (0.5°, August 21–27) returned 82 photos, shown as "9–18 minutes".
- Use Current View at 360° showed "Zoom in to load SPHEREx (max 1°)"; at 0.8° it filled RA 237.58, Dec −27.57, width 0.8 and showed "19 photos match. This usually takes 2–5 minutes."
- Sexagesimal input `16h32m40.2s +66d45m18s` filled RA 248.1675, Dec 66.755.
- IRSA count queries took 4–24 seconds, which is why the bound is 30 seconds.
- Name lookup could not be checked: CDS redirected Sesame to a mirror that returned an error, so the existing search bar failed the same way.

### On-Demand Region Timing, November 10, 2026

Seven requests ran one at a time on local Windows 11 against real IRSA discovery and NASA S3 data, with local Postgres and S3Mock and a cold source cache. `cf dev` does not run containers on Windows, so the production worker image built from `src-worker/Dockerfile` ran `worker.py --once` against request rows inserted the way `createRegion` inserts them. The Durable Object wake and the five-slot pool were not exercised. All seven requests became ready on their first attempt.

| Field, width, UTC dates, 0.910 µm | Photos (TAP = worker) | Total seconds | Input MB |
| --- | --- | --- | --- |
| R Dra (248.167, +66.755), 0.1°, Aug 21 | 20 | 114 | 132 |
| R Dra, 0.3°, Aug 21 | 20 | 170 | 159 |
| R Dra, 1.0°, Aug 21 | 23 | 210 | 343 |
| R Dra, 0.3°, Aug 27 – Sep 2 | 69 | 574 | 598 |
| Barnard's Star (269.452, +4.693), 0.3°, Aug 23–29 | 19 | 176 | 150 |
| R Dra, 1.0°, Aug 27 – Sep 2 | 78 | 877 | 1,477 |
| Amphitrite field (237.58, −27.57), 1.0°, Aug 5–11 | 20 | 162 | 284 |

- An IRSA TAP count of detector-1 footprints intersecting the region's enclosing circle matched the worker's discovered count in every run.
- Processing took 5.7–11.2 s per discovered photo in total. A rejected photo took about 3.7 s. An accepted photo took about 8 s at 0.1°, 13 s at 0.3°, and 16–17 s at 1.0°. Discovery added about 1.6 s per photo, and publishing was under 2% of the total. Every run fell inside the [ADR 0050](adr/0050-pre-submit-photo-count-and-time-range.md) range. The largest run used 1.48 GB of input, 0.36 GB of output, and 877 of 1,800 seconds.
- The Amphitrite request (`21493e4d-ad85-4dd8-9231-17959629f02b`) published August 5 and August 7 snapshots with 5.0% and 13.8% coverage. The August 7 snapshot shows a 24.5 MJy/sr peak, against a median of 0.357, within 3 pixels of JPL's predicted position. Its `OBSERVED_AT` is the August 7 16:11:25 UTC exposure. The August 5 snapshot does not cover the predicted position.
- These are home-network timings with one sample per configuration. They do not establish production timing.

### Viewing Tools In The App, November 10, 2026

Validated on local Windows 11 with `bun run dev` (containers disabled for the session, as above) on the locally processed Amphitrite request `21493e4d-ad85-4dd8-9231-17959629f02b`, which has August 5 (5% coverage) and August 7 (14%) snapshots.

- The default 400% view showed the SPHEREx strips over the DSS2 reference sky. Returning to Off after every mode gave the original image (mean pixel difference 0.06).
- A first version used the `grayscale` colour map and hid the reference sky across whole HEALPix tiles. Testing on the app's tiles showed that only `native` keeps transparency while still applying cuts, stretch, and invert.
- Two-colour: the strip covered on both dates was white, and the strips only August 7 covered were red. The coverage warning appeared. The two dates do not both cover Amphitrite, so no red–cyan pair could be shown on this request.
- Blink alternated between August 7 (three strips) and August 5 (one strip). An earlier version that laid B over A showed no change, because the August 7 snapshot already contains August 5's pixels.
- Moving the timeline to August 5 while comparing switched date B to August 7.

### Viewing Tool Prototypes, November 10, 2026

Scratch prototypes (not in the repository) were reviewed by the team on real SPHEREx frames of the Amphitrite field.

- **Browser prototype:** frames aligned on a 1° TAN grid with SPHEREx quality flags applied, retaining `OVERFLOW` and `OUTLIER` for the moving object, were combined in the browser. Two-colour (A red, B cyan), blink, and fade showed Amphitrite as an obvious red and cyan pair against white stars. Contrast was accepted only when it pivots on the sky level (output = 12 + (value − 12) × gain on 8-bit display values, 400% default). An implementation that brightened from zero washed the background into grain and was rejected. Linear, sqrt, asinh, and log stretches, a background-hiding control, and invert were added without changing the default rendering, checked with pixel hashes. Smoothing was dropped, and sharpening was kept only in the prototype.
- **Aladin check:** the worker's `export_hips` turned two frames into PNG HiPS tiles, which Aladin Lite 3.8.2 loaded with custom `tk-red` and `tk-cyan` colour maps (`addColormap`) and additive blending. It reproduced the two-colour view. Cuts of 12–76 matched the 400% prototype contrast, and asinh, opacity fade, and single-layer reversed colour maps worked. Reversed colour maps saturate to white under additive blending, and Aladin has no sharpening.

### Local On-Demand Region, November 9, 2026

At 12:31:46 UTC (20:31:46 Singapore time), a local request using the Cloudflare Container, Postgres, and S3Mock completed against real IRSA discovery and NASA S3 observations. Request `c382ae2c-b9a3-4452-a001-13b713bbbbf1` covered RA 266.755815°, Dec 65.519527°, width 0.05°, 0.910 µm, and July 20–21 UTC. It assessed 16 sources, accepted three, and published two local snapshots. The July 20 cutoff at 03:04:45.466 UTC reported 90.13% valid-pixel coverage; the July 21 cutoff at 19:50:02.619 UTC reported 98.57%. The request used 134,518,686 input bytes and uploaded 12,410,968 output bytes. These are results for this region, not full-sky or 100% coverage.

The viewer loaded the request from a cold start, reused the exact request from cache, opened it from Regions, changed between both loaded timeline images using Home and End, and displayed the three contributing sources and bandwidth evidence in the then-existing details drawer. The local database and storage services were externally removed during the first attempt and restored with their persistent volumes; the expired lease was reclaimed on the second attempt without exposing a partial generation. The completed request used a manually supplied public gateway CA. Afterward, a fresh local container automatically received the optional development CA binding and made certificate-verified HTTPS requests to IRSA and NASA S3 without manual container changes. These checks preceded the five-slot pool and do not establish its behavior, hosted deployment, production costs, or performance for other regions.

October 17, 2026 local validation of the bucket split passed 75 viewer tests, 44 Python tests with Postgres/S3Mock integration enabled, Python lint/type checks, TypeScript checks, and the production build. Tests verified new atlas uploads, legacy fallback, and publication failure recovery. Neon confirmed both production buckets are private; production asset copying and deployment were not performed. Existing render-purity, bundle-size, and CSS sourcemap warnings remain.

The subsequent October 17 table rename was applied locally. Full-row checksums stayed unchanged for 381 observations, 1,193 source assessments, three bookmarks, four mosaics, and four comparisons. The isolated migration test also preserved table, constraint, and index identities and comparison joins. All 75 viewer tests and 45 Python tests passed with integration enabled, along with lint/type checks and the production build. The production database was not migrated or deployed.

October 17 workflow consolidation checks passed 75 viewer tests, 46 Python tests with local integration enabled, Python lint/type checks, and Justfile formatting. Stub-command checks covered 18 combinations of local/CI settings and service-dependent recipes. The concurrent contrast commit's brightness assertion now matches its 2/98 percentile limits. Actionlint 1.7.12 passed with only its unsupported `queue` diagnostic excluded; that option was checked against [GitHub's current syntax documentation](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#example-queueing-multiple-pending-runs). The combined workflow has not been run on GitHub.

The user-requested October 17 production reset subsequently cleared all application rows and visible objects from both Neon buckets, preserving schema, migration history, and bucket definitions. See [the reset record](../src-worker/README.md#automation-and-rollout). Local strict-routing validation passed 75 viewer tests, 46 Python tests with integration enabled, lint/type checks, and the production build. An atlas object present only in `main` now fails as missing. The strict-routing code was not deployed during the reset.

`just deploy` validates the selected environment file, builds production output, migrates, and uploads the Worker. Use `just environment=production deploy` to select `.env.production`; the default is `.env`. The file must contain nonempty `DATABASE_URL`, `AWS_ENDPOINT_URL_S3`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, and `AWS_REGION`. Only those five settings are copied into an owner-only temporary production secrets file under `.tmp`, which is removed on exit. Provisioning credentials such as `NEON_API_KEY` can remain in `.env`; they are excluded from Worker bindings. The build uses Vite's default production mode; the prebuilt upload explicitly uses `--mode production`. The pinned `cf` TanStack Start adapter rejects explicit build-mode flags, so omit `--mode` from builds and native Preview commands. [Cloudflare Deployment](../.github/workflows/deploy.yml) uses the same recipe and can be invoked with `gh workflow run deploy.yml --ref main`. It does not ingest images. Its child migration uses `CI=true` to skip local Docker startup and teardown. See [ADR 0060](adr/0060-allowlist-deployment-secrets.md) and [ADR 0027](adr/0027-migrate-before-deployment.md). Native branch Preview deployment uses the separate build intent described below.

### Branch Previews

Every repository branch push can deploy. `main` continues to use GitHub's Production environment, Worker `tekong`, Container `tekong-worker`, and `tekong.dennise.me`. Other branches, including `feature/*`, `preview/*`, and `codex/*`, use the GitHub Preview environment and native Worker Previews under the same `tekong` Worker, with automatically isolated Container apps and local Durable Object namespaces plus a Neon child branch. Manual branch runs follow the same routing; tag runs skip deployment. See [ADR 0061](adr/0061-native-worker-previews.md).

Before the first preview, configure the GitHub Preview environment or repository with these settings:

| Setting | Purpose |
| --- | --- |
| Secret `NEON_API_KEY` | Neon API access to create branches and retrieve branch-scoped storage credentials. |
| Variable `NEON_PROJECT_ID` | Existing Tekong Neon project. |
| Variable `NEON_PARENT_BRANCH_ID` | Explicit branch ID to fork, normally the production branch. |
| Variable `NEON_DATABASE_NAME` | Existing database to migrate and use on each child branch. |
| Variable `NEON_ROLE_NAME` | Existing Postgres role for that database. |
| Secrets `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` | Existing repository credentials, available to Preview; allow Worker and Container deployment. |

Keep the five production app secrets scoped to Production. Preview pulls its own values from Neon. The bucket remains named `main` on the child branch; its branch-specific S3 endpoint and credentials address that branch's private bucket view. Both the viewer and Python Container receive those values. Ensure Preview's deployment policy allows the intended branches. On November 13, 2026, the GitHub Preview environment was configured with `NEON_API_KEY` and all four Neon variables. They target project `cold-cloud-98100371`, parent branch `br-dawn-smoke-azdsk9ux` (`production`), database `main`, and role `app`. The user-supplied API key and the same variables are stored in ignored local `.env` with owner-only permissions, preserving the existing local database and S3 settings. Hosted rollout remains pending.

Push a feature branch after it contains the updated workflow, or run `gh workflow run deploy.yml --ref feature/my-change`. The Actions summary and GitHub deployment environment link to `https://tekong-preview-<id>.dennise.dev` and list the parent Worker, native Preview, and Neon branch names. Cloudflare must manage `dennise.dev` in the deployment account, and the API token must permit Custom Domain/DNS updates for that zone. The parent config declares `dennise.dev` for Preview traffic only; each native Preview receives its own subdomain. Names combine a bounded sanitized branch prefix with a hash, so similarly spelled branches remain distinct. Neon branches are reused between pushes without resetting data or refreshing from the parent.

For an explicitly configured local Preview, supply that Preview's five app secrets in `.env.preview`, export the same `CF_PREVIEW_ID` shown in Actions, and run `just environment=preview deploy`. The recipe validates the ID and settings, migrates the isolated Neon database, then runs `cf previews deploy tekong-preview-<id>`. The CLI builds with `isPreview=true`; do not run `just environment=preview build` or reuse a production prebuild. The Preview binding references local class `Worker` without a production `script_name`. Hosted Neon setup continues to use `neondatabase/create-branch-action@v6` and `neonctl@9.4.0`.

`cf` beta.26 does not expose `--secrets-file` for native Preview uploads. The configuration therefore emits only the five app settings as encrypted `secret_text` upload bindings through its escape hatch. Production retains normal secret declarations. The recipe uses `umask 077`: generated Preview server Build Output can contain raw upload values, must remain private and ignored, and must not be uploaded as an artifact. Neon and Cloudflare provisioning keys are excluded from both upload paths.

Apply the parent-domain settings once from a clean `main` checkout containing this configuration. The normal production deployment applies them, or update only the parent triggers without replacing production code:

```sh
just environment=production build
bun x --no-install cf workers triggers deploy --prebuilt --mode production
```

This enables `dennise.dev` for Preview traffic and retains `tekong.dennise.me` for production. Native branch deployment does not apply the parent's domain changes. DNS and certificate provisioning can take time; a `workers.dev` Preview URL may be available first. These trigger commands were documented, not run, during the local change.

Previews are public and inherit the chosen parent's database and private `main` storage view when first created. New writes and deletes stay on the child branch. Inherited queued work can become eligible in the preview, and its five-container cap is separate from production's. Remove a retired native Preview with `bun x --no-install cf previews delete tekong-preview-<id> --worker tekong`, then remove its Neon branch separately after stopping work. Cloudflare owns the Preview's Container/DO cleanup and can evict old Previews at its limits. Git branch deletion and PR closure do not run cleanup, and retained Neon branches can incur charges. Incompatible migration histories require an explicit preview reset or recreation. No preview was published during this workflow change.

On-demand worker source cutouts can persist in `.tmp/atlas-cache/` with verified hashes and a 2 GiB least-recently-used limit. The GitHub Actions image pipeline, fixed-field CLI, and automatic continuation have been removed from this checkout. See [processing operations](../src-worker/README.md#automation-and-rollout).

Deep-sky categories follow the [pinned catalog type codes](https://github.com/ofrohn/d3-celestial/blob/7e720a3de062059d4c5400a379146a601d9010e0/data/readme.md). Position-only entries are classified as M24 (star cloud), M40 (double star), and M73 (asterism). Coathanger / Cr 399 is classified as an [asterism](https://science.nasa.gov/image-article/apod-2015-august-26-collinder-399-the-coat-hanger/) rather than the upstream cluster designation. NGC 2244, labeled Rosette Nebula in the source, remains in Star Clusters because that catalog ID refers to the [cluster inside the nebula](https://science.nasa.gov/photojournal/wise-captures-the-unicorns-rose/).

## Dependency Maintenance

The October 15, 2026 update uses TanStack Start 1.169.2, Router 1.170.44, React 19.3.1, Vite 8.3.4, TypeScript 7.0.2, and Effect 4.0.4. Aladin Lite remains on stable 3.8.2 because its registry `latest` tag points to a beta. Drizzle retains the existing v1 release candidate and migration format. No database migration is required for this dependency update.

The dated workflow and rollout notes below are historical. Image generation no longer runs through GitHub Actions in this checkout.

October 17, 2026 root-layout validation preserved production's 89 atlas files and 92 source assessments, updated paths in 31 rows, and removed the redundant `atlas/` folder after verified copies. The local bucket's 141 files were also moved. No mosaics or comparisons existed in either environment. See [the rollout record](../src-worker/README.md#automation-and-rollout). Reader/writer code remains pending deployment; do not restart the older pipeline revision. Local checks passed 76 viewer tests, 46 Python tests with Postgres/S3Mock integration, TypeScript and Python lint/type checks, and the production build. No browser or production publication smoke test was run for this storage-only change.

October 17, 2026 local workflow/cache validation passed 4 workflow tests, 7 source-cache tests, Actionlint, and Python lint/format checks after removing the scheduled trigger and adding Bun download caches. Tests verify restore/save paths and keys, cache saving before catch-up, checksum validation, corruption recovery, reuse across runs, concurrent access, and the 2 GiB limit. These changes were not pushed or run on GitHub during this task, so hosted cache reuse and speed improvements remain unmeasured.

October 17, 2026 local reference checks for the edited Cloudflare Deployment workflow passed 4 workflow tests, Actionlint, and Python lint/format checks. Commands and tests now use `generate=true`, the Generate Only input, and active-run cancellation. The workflow file was preserved unchanged. Hosted cancellation, cache saving during interruption, and deployment recovery were not exercised. See [ADR 0019](adr/0019-replace-active-workflows.md).

### Workflow Separation Validation October 24, 2026

Local validation passed 4 workflow tests, Actionlint for both workflows, and Python lint/format checks. Tests cover independent push/manual triggers, isolated jobs and concurrency groups, scoped permissions and credentials, migrations before generation, dependency/source caches, and catch-up dispatch to `generate.yml`. No hosted run or production migration was performed for this change; cache transfer and concurrent execution remain unverified on GitHub.

The first hosted generation run, [40071097761](https://github.com/dentolos19/tekong/actions/runs/40071097761), failed at checkout on October 24 with “Repository not found.” Its token declared only Actions write permission, disabling repository Contents access. Cloudflare deployment succeeded independently in [40071097729](https://github.com/dentolos19/tekong/actions/runs/40071097729). Restoring `contents: read` to generation implements the existing permission contract in ADR 0023; the existing workflow regression test failed before the fix and passes afterward. Local checks do not establish hosted generation or publication success.

### Snapshot Validation October 17, 2026

The image-pipeline branch was integrated with Atlas names, the dedicated private bucket, root-level version keys, current workflow settings, and the existing 2/98-percentile brightness/asinh export. The new additive Drizzle migration creates `atlas_snapshots` after the existing table-rename migration. Its earlier branch-only migration was replaced before merging, so main's applied migration history remains unchanged. ADR 0020 retains the branch's snapshot decision without reusing main's ADR 0012 number.

Local validation passed 78 viewer tests, 48 Python tests against Postgres/S3Mock, Python lint/type checks, TypeScript checks, and the production build. Synthetic tests verify latest-valid replacement, preserved holes, per-pixel timestamps, complete-day publication, incremental aligned-FITS checkpoint reuse, late revisions, idempotency, upload/database failure recovery, strict atlas bucket routing, and private resource validation. Production migration, snapshot publication, external survey readiness, and physical-device behavior remain unverified.

Headless Chromium rendered two synthetic snapshots through the real local database and authenticated storage routes. Desktop keyboard and simulated mobile touch checks passed date selection, preserved camera/snapshot state across bookmark navigation, evidence display, image failure/retry, and exploration/analysis mode switching. The temporary local rows and objects were removed afterward. External DSS2 tile readiness and physical devices were not tested.

### Moving-Object Region Validation October 20, 2026

Registration and retry corrections on October 24 were described in [ADR 0024](adr/0024-anchor-relative-registration.md) and [ADR 0025](adr/0025-moving-frame-retries.md). The fixed moving-object processor and comparison routes were later retired by [ADR 0044](adr/0044-retire-preprocessing-paths.md); the following records are historical.

Moving-object regions ([ADR 0022](adr/0022-moving-object-regions.md)) were validated on local Windows 11 against live IRSA SIA discovery, public SPHEREx S3 data, and the JPL Small-Body Identification API. Docker was not running, so `process_moving_group` ran with local stand-ins for Postgres and S3. Catalog publication, `ATLAS_INTEGRATION=1` tests, the viewer, and production were not exercised.

- Under the previous observation rules, all 20 detector-1 exposures of the 1° Amphitrite region from August 5–11, 2026 were rejected: 15 for coverage between 32% and 64%, three for center wavelengths of 1.105–1.131 µm, and two for no spectral calibration at the region center.
- With the moving-object rules and the `0.75-1.15um` group, discovery returned 25 exposures. Seventeen published, with 32–64% coverage and registration residuals of at most 0.05 pixels. Eight were rejected because the region center fell outside the exposure: seven had no spectral calibration at the center, including five detector-2 exposures, and one center fell outside the cutout. None failed or were deferred.
- Every prediction used SPHEREx's recorded state vector. JPL placed 29 Amphitrite (V 10.8–10.9) in all 17 frames, and its predicted pixel was observed in 12. In those 12, a source peaked 60–139 MJy/sr above its local background. For the seven positions also observed more than a day earlier or later, those other frames peaked at most 2.7 MJy/sr at the same pixels. Predictions also listed 964 Subamara (V 16.7), 15688 (1981 UW23, V 17.4), and 122232 (2000 OW5, V 18.9).
- SPHEREx flagged the asteroid's core `SOURCE` and `OVERFLOW` in every observed frame, plus `OUTLIER` on up to 13 of 25 pixels on August 7. The standard quality mask turned those cores into holes, which led to retaining both bits for moving-object regions.
- Stored products totaled 211.6 MB for 17 frames: 133.2 MB of source cutouts, 74.9 MB of aligned FITS, and 3.5 MB of previews. One timed JPL request took 27 seconds.
- The frames' first/99th-percentile linear scale saturates many stars in this crowded field near Scorpius. Display stretch belongs to the planned viewer work.

`uv run python -m unittest discover -s tests` passed 68 tests with seven integration tests skipped, and Ruff and ty passed. The same suite now runs natively on Windows: the cache uses an `msvcrt` lock there, local FITS reads avoid memory mapping, and an atlas test fixture no longer overwrites an open file. The stale 2/98 brightness assertion was restored to the 1/99 limits reinstated by the October 18 revert.

### Moving-Object Review Fix Validation October 24, 2026

Local macOS validation applied the additive retry migration to Compose Postgres and passed all 71 Python tests with `ATLAS_INTEGRATION=1` against Postgres/S3Mock, 79 viewer tests, Ruff lint/format, ty, TypeScript checks, and the production build. Regression checks cover accumulated drift through a bridge and reconstructed published references, capped one-source batches reaching a later bridge, coverage-dependent retry SQL, and comparison rejection of historical ambiguous shifts. The build retains a CSS sourcemap warning. Live IRSA/JPL reprocessing, Windows, browser interaction, production migration, and production publication were not exercised for these corrections.
