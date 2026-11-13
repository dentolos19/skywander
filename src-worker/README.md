# On-Demand SPHEREx Processing

## On-Demand Processing

The atlas processes SPHEREx data only for region requests submitted in SPHEREx Analysis. A Cloudflare Container runs the Python worker; Postgres stores durable requests, inventories, leases, and completed generations. NASA's public S3 holds the upstream FITS files; the existing private Neon S3-compatible `main` bucket stores source cutouts and processed products. The [implementation plan](../docs/on-demand-spherex-plan.md) and [specifications](../docs/specs.md#on-demand-spherex-regions) define the user-facing flow and HTTP contracts.

The GitHub Actions image-generation workflow was disabled on November 9, 2026, and its file was removed. The old fixed-field processing entry points and preprocessed-image APIs are retired. The deployment workflow remains. Production migration removed seven obsolete tables while historical migrations remain; inventoried preprocessing rows and objects were removed during cutover. See [ADR 0037](../docs/adr/0037-remove-actions-image-pipeline.md) and [ADR 0053](../docs/adr/0053-retire-legacy-catalog.md).

The on-demand implementation was deployed on November 10, 2026. Its first production request reached Ready on November 11 in Asia/Singapore, processing 16 observations into one published snapshot with 24.56% valid-pixel coverage. Browser display and five-way concurrency remain unverified; see the [cutover record](../docs/deployment.md).

A November 9, 2026 local request processed real IRSA/NASA sources into two cached snapshots using local Postgres and S3Mock. This preceded the five-slot pool. See the [local region record](../docs/development.md#local-on-demand-region-november-9-2026) for the requested geometry, coverage, and recovery details; this does not establish production rollout.

## On-Demand Worker

The worker queries the fixed union of `spherex_qr3` and `spherex_qr3_deep`, deduplicating the same FITS object and processing revision. The request's `collection` field denotes the QR3 release family, while the request identity includes both queried collections. It accepts widths from 0.05° through 1°, at most 31 inclusive UTC calendar days, and one `0.910um` or `0.931um` band on a 6.2-arcsecond grid. Discovery is capped at 1,000 unique source revisions across the union, with conservative row limits on individual collection responses.

A request may consume at most 8 GiB of input and 2 GiB of uploaded output across retries. Each attempt is limited to 1,800 seconds and at most three claims. These are cumulative network budgets; the worker still processes sources sequentially and retains its separate bounded block and cutout caches. A reached work limit yields a `limited` state, not a partially completed generation. See [ADR 0047](../docs/adr/0047-region-work-budgets.md).

The worker freezes a complete discovery inventory with upstream ETags. A retry uses that inventory; an explicit refresh performs new discovery. Analysis exposes Retry and Refresh for limited requests too. Retry retains cumulative accounting and can stop again at an unchanged exhausted budget; Refresh explicitly restarts the allowance. Neither changing code nor resubmitting an exact request automatically reruns old limited work. It validates source revisions before acquisition and commits a generation only after processing completes. Failures, empty results, limits, and cancellations are distinct states. The previous completed generation remains available during a refresh or unsuccessful attempt.

The public Regions panel reads `GET /api/sky/regions` for paginated cached generations, sanitized active `processing` requests, and up to 100 most recently updated failed, limited, or canceled requests in `failed`. It requires no account and does not wake the worker. An anonymous same-origin visitor can cancel active shared work from Regions or the selected Analysis panel; cancellation affects everyone. Canceling revokes the lease and preserves the inventory, counts, attempts, and last good generation. The parent observes revocation on its roughly 15-second polling cycle, subject to database delay, and terminates the job process tree, including optional detection. Retry uses the remaining budgets and attempt allowance. See [ADR 0042](../docs/adr/0042-public-region-cancellation.md).

Production limits new or retried attempts to 10 globally per 24 hours and three per client per hour; wake-only retries are limited to 20 globally per 24 hours and five per client per hour. Quota responses include `retry_at` and `Retry-After` so the UI can display the reset in the visitor's local time. The trusted development build bypasses only these rolling quotas; per-request source, byte, time, and three-attempt limits still apply. See [ADR 0043](../docs/adr/0043-region-quota-scope-and-reset.md).

After supervision stops, Analysis offers Retry for active jobs with no updates for two minutes. The server still checks that the lease has expired before waking work. Queued requests retain their 30-second Retry threshold, and retries retain the existing quotas and per-request accounting.

## Configuration

Copy `.env.template` to `.env` for local Postgres and S3Mock settings. `just` uses `.env` by default and `.env.<environment>` when an environment is selected. The current development `.env` points to local Postgres on port 5433; the separate `.env.production` points to Neon. Before processing or migrating, confirm the selected environment because the worker writes to its configured database and bucket.

`just migrate` applies pending schema migrations, including `20261109102048_on_demand_regions`, `20261109120257_canceled_region_jobs`, and the destructive `20261110154457_retire_preprocessing_tables`. Coordinate the last migration with deployment if the database still serves the older application. `just worker` drains queued requests and exits; `just worker-once` processes at most one. Both start Compose without automatically stopping it; use `just decompose` afterward. These are worker operations, not a fixed-field generation command.

`src-worker/Dockerfile` starts `src-worker/worker.py --serve` on private port 8080. A fixed pool of up to five Durable Objects wakes containers with `POST /wake` and checks `GET /health`; these endpoints are not visitor APIs. Each container processes one request at a time and claims work from the existing Postgres queue. A sixth request waits for capacity. An idle container stops immediately; the SDK's two-minute inactivity timeout remains a fallback. A healthy request leased by another worker does not keep the idle container awake. A bounded alarm may wake a stopped slot when an unexpired lease becomes recoverable. Supervisors continue checking while work remains, without a fixed queue-lifetime cutoff. They stop retrying after three consecutive startup or health failures; explicit retry may be needed then. Failed wake RPCs try unused slots, still capped at five identities. See [ADR 0049](../docs/adr/0049-active-worker-supervision.md). The existing five Worker database/storage secrets are forwarded to each container. The pool is implemented locally and has not been rolled out. See [ADR 0038](../docs/adr/0038-cloudflare-region-worker.md) and [ADR 0046](../docs/adr/0046-bounded-worker-pool.md).

When Cloudflare provides `/etc/cloudflare/certs/cloudflare-containers-ca.crt`, the worker adds it to a temporary trust bundle alongside system certificates. If a local network requires an additional trusted public gateway CA, put its PEM certificate in ignored `.tmp/gateway-local-ca.crt` before starting `cf dev` or `just start`; the development configuration forwards it as `ATLAS_DEV_CA_PEM` when the container starts. The production configuration does not declare or forward that binding, and `.tmp` is excluded from the image. Do not include private keys. Certificate verification stays enabled. See [ADR 0045](../docs/adr/0045-development-container-ca.md).

On November 9, 2026, a fresh local container received the configured development CA automatically and made certificate-verified HTTPS HEAD requests to IRSA and NASA S3, both returning 200. That local check did not establish hosted behavior; the later production publication is recorded separately in [deployment.md](../docs/deployment.md).

## Processing And Publication

1. Validate the request geometry, UTC date bounds, wavelength, source location, and release family. IRSA SIA2 supplies footprints and cloud locations; S3 object keys do not provide a sky-coordinate search.
2. Read anonymous FITS sections from NASA S3, retaining native wavelength calibration and flags. Validate SIA and FITS dates, celestial WCS, calibrated units, variance, source ETag, and allowable source URLs.
3. Select wavelength per pixel, mask bad flags and invalid/nonpositive variance, and reject sources with more than 10% unusable wavelength-selected pixels. Reproject valid samples onto the requested TAN grid while propagating variance. Unobserved or invalid pixels remain transparent.
4. Construct cumulative daily snapshots with each pixel's latest valid source through the cutoff. Retain observation timestamps, wavelength/bandwidth ranges, quality warnings, source evidence, and per-pixel observation time in the aligned FITS. WCS-WAVE is suitable for visualization; this is not a motion detection or a science-grade photometry product.
5. Before the generation is committed, search the region's full-band detection frames for moving-source candidates and validate them. See [Candidate Detection](#candidate-detection); a detection problem never blocks the imagery.
6. Create sparse HiPS tiles at orders 3–6, with content-addressed PNG objects. Upload required assets before committing the immutable snapshot rows, then fence and commit the completed request generation. Catalog and tile routes expose only snapshots in committed on-demand generations.

Python and TypeScript share the scientific identity version in `src-worker/processing-version.json`. Version 6 adds optional full-band candidate analysis and candidate runs; since version 5 it is stored in request parameters and frozen inventories; the API and worker reject missing or incompatible versions before resuming or refreshing. Load Region creates a compatible request; historical cached generations remain readable. Drain older worker versions before admitting jobs for a different scientific version, including version-5 workers before version 6. The queue does not route between mixed scientific versions. Candidate migration `20261112044258_request_candidates` must run before publishing version-6 candidate results. Increment the version when calibration, quality, reprojection, or snapshot algorithms change. See [ADR 0050](../docs/adr/0050-versioned-region-jobs.md).

## Candidate Detection

Each generation with imagery is searched for moving-source candidates ([ADR 0054](../docs/adr/0054-request-scoped-candidate-detection.md), [specification](../docs/specs.md#candidate-detection)). Candidates are possible moving sources for investigation, never discoveries. This is implemented locally and not deployed.

- `atlas_run.assess` prepares and uploads imagery only. Once required snapshot assets exist, `worker.run_detection` supervises a separate `--detect` subprocess with a hard deadline. The child opens its own Postgres connection, uses the parent's absolute attempt deadline and lease token, and charges the same durable input-byte ledger. The parent retains publication ownership and lease fencing. See [ADR 0057](../docs/adr/0057-isolated-candidate-work.md).
- `detection_frames.prepare_frame` reuses verified source cutouts in `.tmp/atlas-cache/`. Evicted and off-band sources may need another anonymous FITS section read, counted against the existing 8 GiB cumulative input limit. Full-band frames remain in subprocess memory; no full detection frame or extra source FITS is uploaded. Required imagery uploads precede bounded optional candidate PNG strips. Normal wavelength acceptance and snapshot inputs are unchanged.
- `detect_candidates.detect_region` processes the first 150 inventoried exposure revisions in time order. Accepted frames are reordered by authoritative FITS observation time before association. Refinement discards groups with fewer than three detections after its final pass, preventing an empty weighted fit. It extracts sources (`source_detection.py`), removes statistically stationary groups and links movers across short or long baselines (`track_association.py`), ranks tracks, and applies fixed validation rules. A 200,000-pair cap applies while allocating seeds, before clustering; bounded searches are reported as incomplete.
- `known_objects.py` asks JPL about eligible candidates, using headers from the actual cutouts and at most 12 exposures within 240 seconds. Each request's total timeout covers retries and streaming; a blocked read runs in a daemon owned by the disposable detector process. A candidate is `matched`, `no_match`, or `not_completed`.
- `database.save_candidate_run` stores the run and candidates in the generation's fenced transaction ([ADR 0055](../docs/adr/0055-generation-scoped-candidate-catalog.md)). Apply migration `20261112044258_request_candidates` first.

A run ends as `complete`, `incomplete` (`frame_limit` or `seed_limit`), `skipped` (fewer than three usable exposures, time, or input budget), or `failed`. Summaries distinguish inventoried exposures from usable exposures searched and state why work did not complete. Detection has at most 600 seconds including startup and never receives the last 120 seconds of the attempt. The parent kills and reaps overlong searches, including native-library work, then publishes imagery. Linux/macOS job cancellation and crash cleanup signal the entire process group; Windows uses `taskkill /T /F` while the direct parent remains alive; cleanup after an unexpected parent crash has not been established on Windows. No detection process may publish a generation. Thresholds in `config.py` remain starting values, with real-data results and sensitivity limits in the [development record](../docs/development.md#candidate-detection-on-real-regions-november-12-2026).

`candidate_evaluation.py` still provides known-object recovery, ranker comparison, and injection completeness for in-memory frames; it has no command-line entry point. The synthetic demo seeder was removed with the fixed-region pipeline it depended on.

## Branch Deployments

Native Worker Previews run under the parent `tekong` Worker. The updated URL layout uses one Preview per normalized branch name at `<branch-name>.tekong.dennise.dev`; successive commits update it while retaining the same Neon database and bucket. The nested parent domain and native `zuhair` Preview deployed successfully on November 13, 2026; see the [nested rollout record](../docs/deployment.md#nested-preview-rollout-november-13-2026). See [ADR 0062](../docs/adr/0062-stable-branch-preview-hostnames.md). Cloudflare provisions an isolated Container application and Durable Object namespace for each Preview, while Neon supplies a separate queue and private `main` bucket endpoint. The Preview binding names local class `Worker` without a production `script_name`. The five-slot pool, production quotas, and scientific budgets apply independently to each Preview. A new Neon branch inherits the parent's rows and objects, including queued work that may become eligible; later writes remain isolated. Git branch deletion does not remove hosted resources, and deleting a Cloudflare Preview does not delete its Neon branch. See [Preview Setup And Cleanup](../docs/development.md#branch-previews) and [ADR 0061](../docs/adr/0061-native-worker-previews.md). The native `feature/region-explorer` Preview deployed successfully on November 13, 2026; see the [rollout record](../docs/deployment.md#native-preview-rollout-november-13-2026).

## Candidate Exposure Cutouts

After candidate validation, `candidate_cutouts.write_cutouts` derives optional aligned exposure sequences from the detector's in-memory frames. It applies the measured registration offsets on a common sky grid, includes missing detections and neighboring exposures, and computes one shared brightness stretch. Full-band input is retained only in detector memory; only the bounded human-review PNG strips are uploaded. See [ADR 0058](../docs/adr/0058-candidate-exposure-cutouts.md).

Each of the first 200 API-ranked candidates can have up to 12 frames, each 32–640 pixels square, under `<version>/candidates/<run-id>/<candidate-key>.png`. Longer sequences are sampled and labeled. Metadata in the candidate's evidence records dates, pixel scale, coverage, target coverage, measured/fitted marker coordinates, and wavelength ranges across the usable source/request overlap. Masks remain transparent. The public candidate schema removes the internal storage key.

These uploads happen after required imagery assets and share the remaining 2 GiB output budget and 600-second detector deadline, including existing input/lease accounting. Completed analysis is atomically checkpointed before uploads and after each finished strip; the supervisor retains that checkpoint if an upload stalls until the deadline. A failed or limited optional upload leaves unavailable evidence and preserves candidates and imagery; a lost lease still stops publication. Generation fencing and membership checks prevent uncommitted or cross-request reads. Historical candidate evidence needs no migration and remains usable without cutouts. The detector algorithm is 2.2.1; scientific imagery version remains 6.

## Source Cache

Completed source cutouts and SHA-256 hashes may be reused from `.tmp/atlas-cache/` in the processing environment. Cache identity includes upstream revision/ETag, field geometry, wavelength-independent inputs, and processing version. Validate size and digest on hits; corrupt and incomplete entries are replaced. A filesystem lock protects access and least-recently-used eviction, with a 2 GiB cap. Container-local storage is disposable; durable source and processed assets live in the private `main` bucket.

Remote FITS sections use a separate ETag-keyed in-memory block cache: 1 MiB per block, up to four blocks per source and four retained sources, for at most 16 MiB of cached blocks per container. This bound does not include FITS arrays or other worker memory and does not replace the per-request input budget.

Explicit refresh performs new SIA discovery; retries reuse the request's frozen inventory and accumulated resource accounting. Caching does not establish source freshness beyond the recorded inventory and ETags.

## Atlas Products

Current on-demand products are stored under a request/inventory-derived 24-character version:

```text
<version>/sources/<assessment-id>/source.fits
<version>/sources/<assessment-id>/<wavelength>/fragment.fits
<version>/candidates/<run-id>/<candidate-key>.png
<version>/snapshots/<snapshot-id>/aligned.fits
<version>/snapshots/<snapshot-id>/a/...
<version>/tiles/<sha256>.png
```

Assets are private. Published snapshot and tile routes validate UUIDs, object paths, asset membership, and committed-generation membership before reading storage. Shared PNG mappings remain limited to their version.

## Latest Valid Snapshots

A snapshot is a cumulative map, not a single exposure. Each valid pixel records its latest eligible source through the cutoff; newer holes retain earlier valid pixels. The timeline contains the selected request's committed snapshots. Revisions and source evidence remain immutable, and a refresh preserves the last good generation if it fails, is canceled, or produces no usable snapshot.

## Viewer API

The public region directory and request APIs are described in [Shared URLs and Interfaces](../docs/specs.md#shared-urls-and-interfaces). `GET /api/sky/map/catalog?request=<uuid>&snapshot=<uuid>` requires a request and returns one committed generation's full timeline: current by default, or containing the requested snapshot, preferring the current generation and then the newest matching historical generation. It never mixes refreshed and historical snapshots for the same date. See [ADR 0051](../docs/adr/0051-generation-scoped-timelines.md). `/api/sky/snapshots/<uuid>` and `/api/sky/tiles/<uuid>/<resource>` serve committed on-demand products.

The previous fixed-observation, weekly-comparison, and HiPS comparison routes are retired. Inventoried production legacy rows and objects were removed and are not accessible through the current snapshot/tile routes. Root-page legacy frame-pair parameters are ignored.

## Local Development And Checks

Install dependencies and start local services with:

```sh
cp .env.template .env
just install
just compose
just migrate
just start
```

The interactive viewer creates requests in Analysis mode. The worker can be run separately using `just worker` or `just worker-once`. See [local development](../docs/development.md#on-demand-region-controls) for controls, deployment configuration, and service lifetime. Python dependencies remain locked in `uv.lock`.

## Resumable generation

This heading is retained for historical links. Fixed-field generation and automatic catch-up are retired by [ADR 0044](../docs/adr/0044-retire-preprocessing-paths.md). On-demand retry instead resumes one durable request using its frozen inventory and accumulated limits.

## Moving-Object Regions

This heading is retained for historical links. Fixed moving-object region processing, JPL prediction generation, and the individual-observation frontend have been retired. Inventoried obsolete production rows and objects were removed at cutover. [ADR 0022](../docs/adr/0022-moving-object-regions.md) records the earlier design.

## Automation And Rollout

The Cloudflare deployment workflow remains; `just deploy` builds, applies database migrations, and uploads the Worker. It does not run image generation. The GitHub Actions Atlas Generation workflow was disabled remotely and removed. The November 10 production cutover is recorded in [deployment.md](../docs/deployment.md). Keep Cloudflare account/API credentials outside the Worker secrets file because every key in that file becomes a Worker secret.

The following records are historical:

- On October 9, 2026, a local fixed-field run assessed 419 QR3 revisions and produced July 20/July 27 weekly comparisons, with 27.3% and 25.9% shared coverage at the two wavelengths.
- On October 12, 2026, [production run 38193182529](https://github.com/dentolos19/tekong/actions/runs/38193182529) reported 500 assessments and two ready weekly comparisons. Those historical comparisons are no longer served by the retired app endpoints.
- On October 17, 2026, a user-requested production reset cleared application rows and visible bucket objects; a later run repopulated production. A subsequent root-layout migration preserved 89 visible atlas objects and 92 assessments while updating owned paths. These historical facts do not describe current production contents.
