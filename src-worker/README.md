# On-Demand SPHEREx Processing

## On-Demand Processing

The Atlas pipeline processes SPHEREx data only for region requests submitted in the Sky Viewer’s SPHEREx Analysis mode. Sky Viewer names the general exploration interface; Atlas names the SPHEREx imagery and processing domain. A Cloudflare Container runs the Python worker; Postgres stores durable requests, inventories, leases, and completed generations. NASA's public S3 holds the upstream FITS files; the existing private Neon S3-compatible `main` bucket stores source cutouts and processed products. The [implementation plan](../docs/on-demand-spherex-plan.md) and [specifications](../docs/specs.md#on-demand-spherex-regions) define the user-facing flow and HTTP contracts.

The GitHub Actions image-generation workflow was disabled on November 9, 2026, and its file was removed. The old fixed-field processing entry points and preprocessed-image APIs are retired. The deployment workflow remains. Production migration removed seven obsolete tables while historical migrations remain; inventoried preprocessing rows and objects were removed during cutover. See [ADR 0037](../docs/adr/0037-remove-actions-image-pipeline.md) and [ADR 0053](../docs/adr/0053-retire-legacy-catalog.md).

The on-demand implementation was deployed on November 10, 2026. Its first production request reached Ready on November 11 in Asia/Singapore, processing 16 observations into one published snapshot with 24.56% valid-pixel coverage. The cached snapshot and its one-date timeline rendered in the production browser on November 13. Five-way concurrency remains unverified; see the [cutover record](../docs/deployment.md).

A November 9, 2026 local request processed real IRSA/NASA sources into two cached snapshots using local Postgres and S3Mock. This preceded the five-slot pool. See the [local region record](../docs/development.md#local-on-demand-region-november-9-2026) for the requested geometry, coverage, and recovery details; this does not establish production rollout.

## Wavelength Ranges

Version 12 supports eight narrow presets, six detector-wide ranges, the full 0.750–5.000 µm interval, and canonical custom range IDs such as `0.800-1.050um`. The lower bound must be smaller than the upper bound and both must lie within 0.750–5.000 µm. Presets retain their exact limits in `processing-version.json`; do not change a mapping without a new scientific processing version. See [ADR 0090](../docs/adr/0090-fixed-wavelength-ranges.md).

Discovery and on-demand source crops use the same range that masks calibrated pixels and labels every daily snapshot. A broader interval can increase usable coverage and transfer cost without guaranteeing full coverage. It combines wavelengths rather than producing a common effective passband for photometry. Pixel masks, source budgets, and timeline composition remain enforced. Deploy matching version-12 app and worker images together after draining incompatible workers; no migration or image/index preprocessing is required for these choices. Running processes were not restarted by this change.

## On-Demand Worker

The worker queries live IRSA SIA for DR1 and QR3 Level 2 spectral images, including wide/deep exposures, falling back to the application-owned Neon index after service or response failures. Both paths deduplicate FITS objects and processing revisions. New requests use `collection=spherex_dr1_qr3` and processing version 12; the shared manifest lists both releases. DR1 cubes are excluded. Existing width (0.05°–1°), 31-day inclusive interval, 6.2-arcsecond grid, and 1,000-source discovery limits remain. Partial index results are candidates rather than a complete archive inventory; an incomplete-empty index leaves coverage unknown. A valid live empty result does not fall back. See [ADR 0082](../docs/adr/0082-s3-observation-index.md) and [ADR 0083](../docs/adr/0083-live-irsa-with-index-fallback.md).

SIA collection queries run concurrently, request identity encoding, and accept at most 16 MiB each. Unexpected content encoding triggers indexed fallback. Requests use a 30-second total/read timeout and five-second connect timeout, with a shared 30-second deadline checked after headers and between available-byte reads. Socket/header waits can outlast that shared deadline; this is not hard wall-clock cancellation. Any collection failure discards all live results before fallback, while any explicit overflow retains the work limit. Web TAP availability/count queries retain their separate 15-second timeout and 4 MiB limit.

A request may consume at most 8 GiB of input and 2 GiB of uploaded output across retries. Each attempt is limited to 1,800 seconds and at most three claims. These are cumulative network budgets; the worker still processes sources sequentially and retains its separate bounded block and cutout caches. A reached work limit yields a `limited` state, not a partially completed generation. See [ADR 0047](../docs/adr/0047-region-work-budgets.md).

The worker freezes the discovered inventory with upstream ETags; a partial fallback inventory can omit other observations. A retry uses that inventory and restores its incomplete-index flag; an explicit refresh performs new discovery. Ready and empty partial analyses warn that more observations may become available and invite a later refresh. This warning describes the latest attempt rather than the completeness of a prior published generation. Analysis exposes Retry and Refresh for limited requests too. Retry retains cumulative accounting and can stop again at an unchanged exhausted budget; Refresh explicitly restarts the allowance. Neither changing code nor resubmitting an exact request automatically reruns old limited work. It validates source revisions before acquisition and commits a generation only after processing completes. Failures, empty results, limits, and cancellations are distinct states. The previous completed generation remains available during a refresh or unsuccessful attempt.

The Regions tab in Analysis reads `GET /api/sky/regions` for paginated cached generations, sanitized active `processing` requests, and up to 100 most recently updated failed, limited, or canceled requests in `failed`. It requires no account and does not wake the worker. An anonymous same-origin visitor can cancel active shared work from Processing or the selected region’s details; cancellation affects everyone. Canceling revokes the lease and preserves the inventory, counts, attempts, and last good generation. The parent observes revocation on its roughly 15-second polling cycle, subject to database delay, and gives the child up to five seconds to stop before forcing termination. Retry uses the remaining budgets and attempt allowance. See [ADR 0042](../docs/adr/0042-public-region-cancellation.md).

The November 16 local quota policy allows 100 new or retried admissions globally per rolling 24 hours and ten per connection per hour; wake-only retries allow 200 globally per rolling 24 hours and twenty per connection per hour. Deployment is pending. Worker concurrency and per-job safety limits are unchanged. See [ADR 0104](../docs/adr/0104-shared-processing-quota-visibility.md). Quota responses include `retry_at` and `Retry-After` so the UI can display the reset in the visitor's local time. The trusted development build bypasses only these rolling quotas; per-request source, byte, time, and three-attempt limits still apply. See [ADR 0043](../docs/adr/0043-region-quota-scope-and-reset.md).

After supervision stops, Analysis offers Retry for active jobs with no updates for two minutes. The server still checks that the lease has expired before waking work. Queued requests retain their 30-second Retry threshold, and retries retain the existing quotas and per-request accounting.

## Configuration

Copy `.env.template` to `.env` for local Postgres and S3Mock settings. `just` uses `.env` by default and `.env.<environment>` when an environment is selected. The current development `.env` points to local Postgres on port 5433; the separate `.env.production` points to Neon. Before processing or migrating, confirm the selected environment because the worker writes to its configured database and bucket.

`just migrate` applies pending schema migrations, including `20261109102048_on_demand_regions`, `20261109120257_canceled_region_jobs`, and the destructive `20261110154457_retire_preprocessing_tables`. Coordinate the last migration with deployment if the database still serves the older application. `just worker` drains queued requests and exits. It starts Compose without automatically stopping it; use `just decompose` afterward. These are worker operations, not a fixed-field generation command.

`src-worker/Dockerfile` starts `src-worker/worker.py --serve` on private port 8080. A fixed pool of up to eight Durable Objects wakes containers with `POST /wake` and checks `GET /health`; these endpoints are not visitor APIs. Each container processes one request at a time and claims work from the existing Postgres queue. A ninth simultaneous region/product request waits for capacity. An idle container stops immediately; the SDK's two-minute inactivity timeout remains a fallback. A healthy request leased by another worker does not keep the idle container awake. A bounded alarm may wake a stopped slot when an unexpired lease becomes recoverable. Supervisors continue checking while work remains, without a fixed queue-lifetime cutoff. Capacity and runtime-restart failures back off for up to 15 minutes; other startup or health failures stop after three consecutive failures. Explicit retry may be needed then. Busy workers remain supervised during queue-database health failures. Failed wake RPCs try unused slots, still capped at eight region identities. See [ADR 0049](../docs/adr/0049-active-worker-supervision.md). The existing five Worker database/storage secrets are forwarded to each container. The eight-region-slot routing and ten-container cap are deployed; eight-way scientific processing remains unverified. See the [November 15 handover](../docs/deployment.md#worker-instance-handover--november-15-2026). See [ADR 0038](../docs/adr/0038-cloudflare-region-worker.md), [ADR 0046](../docs/adr/0046-bounded-worker-pool.md), and the [deployment record](../docs/deployment.md).

When Cloudflare provides `/etc/cloudflare/certs/cloudflare-containers-ca.crt`, the worker adds it to a temporary trust bundle alongside system certificates. If a local network requires an additional trusted public gateway CA, put its PEM certificate in ignored `.tmp/gateway-local-ca.crt` before starting `cf dev` or `just start`; the development configuration forwards it as `ATLAS_DEV_CA_PEM` when the container starts. The production configuration does not declare or forward that binding, and `.tmp` is excluded from the image. Do not include private keys. Certificate verification stays enabled. See [ADR 0045](../docs/adr/0045-development-container-ca.md).

On November 9, 2026, a fresh local container received the configured development CA automatically and made certificate-verified HTTPS HEAD requests to IRSA and NASA S3, both returning 200. That local check did not establish hosted behavior; the later production publication is recorded separately in [deployment.md](../docs/deployment.md).

## Processing And Publication

1. Validate the request geometry, UTC date bounds, wavelength, source location, and release family. Live IRSA discovery or the Neon fallback supplies conservative spatial candidates and validated S3 locations; raw bucket keys alone do not support spatial search.
2. Read anonymous FITS sections from NASA S3, retaining native wavelength calibration and flags. Validate indexed and FITS dates, celestial WCS, calibrated units, variance, source ETag, and allowable source URLs.
3. Select wavelength per pixel, mask bad flags and invalid/nonpositive variance, and reject sources with more than 10% unusable wavelength-selected pixels. Reproject valid samples onto the requested TAN grid while propagating variance. Unobserved or invalid pixels remain transparent.
4. Construct cumulative daily snapshots with each pixel's latest valid source through the cutoff. Retain observation timestamps, wavelength/bandwidth ranges, quality warnings, source evidence, and per-pixel observation time in the aligned FITS. WCS-WAVE is suitable for visualization; this is not a motion detection or a science-grade photometry product.
5. Create one sparse HiPS layer per snapshot at orders 3–6, with content-addressed PNG objects. Upload required assets before committing the immutable snapshot rows, then fence and commit the completed request generation. Catalog and tile routes expose only snapshots in committed on-demand generations. Date comparison loads two snapshot layers in the browser. See [ADR 0069](../docs/adr/0069-retire-remaining-preprocessing-adapters.md).

Python and TypeScript share the scientific identity in `src-worker/processing-version.json`. Version 8 added DR1, version 9 changed exposure previews, version 10 introduced the S3 metadata index and canonical S3 source IDs, and version 11 uses live-first discovery with indexed fallback. Jobs and frozen inventories record the version; incompatible retry/refresh work is rejected. Regions → New Region → Load Region creates a current request; pre-reset data is retired. Drain older workers before version-11 admission, including the spectrum engine change to 8. Mixed-version queue routing is not supported. Apply the additive index migration first. See [ADR 0050](../docs/adr/0050-versioned-region-jobs.md), [ADR 0082](../docs/adr/0082-s3-observation-index.md), and [ADR 0083](../docs/adr/0083-live-irsa-with-index-fallback.md).

## Branch Deployments

Only `main` deploys Worker `tekong` and Container `tekong-worker` to `tekong.dennise.me`. Native Worker Previews, branch Neon provisioning, and the preview parent domain are retired. Local development remains available through `bun run dev`. See [ADR 0094](../docs/adr/0094-production-only-deployments.md).

## Container Failure Recovery

The November 15 hardening changes were deployed in [run 43731791942](https://github.com/dentolos19/tekong/actions/runs/43731791942). The [handover record](../docs/deployment.md#worker-instance-handover--november-15-2026) confirms inactive legacy instances and the new index instance running; fault recovery and new scientific jobs were not exercised. See [ADR 0102](../docs/adr/0102-bounded-container-recovery.md) and [the specification](../docs/specs.md#cloudflare-failure-recovery).

| Symptom                                       | Recovery And Resolution                                                                                                                                                                                                                                                                                                                                                                                                                 |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Maximum running instances exceeded.           | Region alarms retry with increasing delays for up to 15 minutes. Index startup releases its claim for the next cron. Saved queue rows and checkpoints are retained. If persistent, inspect actual running instances and the configured application limit; drain legacy identities using the [cutover procedure](../docs/development.md#container-instance-names). Do not create more identities or raise public quotas as a workaround. |
| Concurrency block waited too long.            | Apply the Worker change that moves lifecycle IO outside application concurrency blocks. The installed Container SDK still owns its internal blocks. If errors persist, inspect the failing callback and SDK/runtime logs.                                                                                                                                                                                                               |
| Container unavailable or restarting.          | Region watches retry within the bounded recovery window. Wait before retrying the saved job from Regions; do not duplicate submissions. An index claim expires after 900 seconds if its recovery was interrupted.                                                                                                                                                                                                                       |
| Index health cannot be confirmed.             | Two health retries precede release. Completed metadata and its checkpoint remain. The next cron resumes after release; failed stop retains the claim until expiry. Inspect container health, database connectivity, and the affected partition error if repeated.                                                                                                                                                                       |
| HTTP 503 from observation estimates.          | Coverage is unknown while the database/index is unreachable or incomplete. Retry availability after the indicated delay; view previously loaded imagery. Check database connectivity and index status if repeated. Never mark a partial index complete to clear an error.                                                                                                                                                               |
| HTTP 502 from Gaia/AllWISE overlays.          | Gaia already tries its partner mirror. Wait, toggle the affected layer off/on, and try a smaller view. Reference catalog outages do not invalidate SPHEREx imagery.                                                                                                                                                                                                                                                                     |
| Spectrum capacity, timeout, or archive error. | The response distinguishes runtime 503, archive 502, and busy-slot 429 with retry guidance. Wait a minute and Plot again; reduce the date range after a timeout. Failures and incomplete measurements are not cached.                                                                                                                                                                                                                   |
| Runtime rollout exit 143.                     | Expected lifecycle activity during an update. Preserve published generations and checkpoints, and let token-fenced supervision/expired leases recover interrupted work. Investigate repeated exits outside a planned rollout.                                                                                                                                                                                                           |

Private health/wake calls have 10-second timeouts. Spectrum startup and response share a 270-second timeout. Operator logs include failure categories and resolutions without raw connection strings or provider response bodies. Terminal recovery failures remain errors; expected capacity/restart events are warnings. Rebuild both Worker and Container image for this change; no migration or scientific-version bump is required. Follow the separate identity cutover before activating new pool names.

## Observation Metadata Index

Apply `migrations/20261115030947_observation_index` to the configured database before running the new app or worker. It adds three `spherex_` metadata tables, built-in PostgreSQL spatial indexes, and `spherex_search` / `spherex_index_status` SQL functions; no PostGIS, private source credentials, or bucket migration is needed. The migration's custom function SQL is not represented in the Drizzle schema snapshot, so preserve it in future migrations.

```sh
just index                  # Local configured database, at most 10 pages.
just index 2                # A shorter local batch.
# Repeat just index to resume from the saved checkpoint.
# Explicit environment, useful for a controlled bootstrap:
uv run --env-file .env.production python src-worker/observation_index.py --pages 10
# Prioritize a planning period already listed in spherex_partitions:
uv run --env-file .env python src-worker/observation_index.py --pages 2 --prefix qr3/level2/2026W20_2A/
# Seed a JSON array of known public S3 FITS keys into unfinished scans:
uv run --env-file .env python src-worker/observation_index.py --sources .tmp/known-source-keys.json
# Or bootstrap the bundled five example fields with metadata only:
uv run --env-file .env python src-worker/observation_index.py --sources src-worker/benchmark-sources.json
```

Confirm `DATABASE_URL` before running: index writes go to that database. The source endpoint is fixed to anonymous AWS S3 in `us-east-1`, independently of the private `main` bucket credentials. `--workers` accepts 1–16 concurrent header readers (default eight); pages contain at most 250 listed objects. New/changed FITS files use an ETag-conditioned 64 KiB prefix read, which may contain leading data bytes but never decodes image planes. The catalog uses celestial WCS caps and broad detector bands, not measured narrow-band coverage. It does not prepare cutouts, previews, timelines, or images. Unchanged ETags reuse existing metadata.

The CLI holds a direct-session indexer lock. Each successful page commits records and its continuation token together. First-time pages are visible as incomplete positive data. A refresh builds a replacement scan while keeping the last published scan, swaps only after completion, and removes superseded metadata for that partition. Failed listing/header reads retain the cursor and publication. `error` stores the latest partition failure; failed partitions normally cool down for five minutes so other partitions can advance. A matching explicit `--prefix` can retry immediately. A permanently invalid object can block its partition and needs operator attention. Do not manually mark an unfinished scan complete.

For a controlled bootstrap, `--sources` reads a JSON array of 1–1,000 DR1/QR3 spectral-image S3 keys, not URLs or image data. The CLI lists release partitions, validates key shapes, fetches a fresh S3 HEAD for each key, and checks the bounded FITS headers against that ETag before publishing metadata. Only unfinished scans without a separate completed publication accept hints; already completed partitions require a normal refresh. Seeded rows are flagged `index_seeded`, the existing scan cursor is retained, and the catalog remains incomplete. Subsequent enumeration confirms listed keys and removes unconfirmed seeds when it finishes. `--sources` is one-shot and cannot be combined with `--loop` or `--prefix`. It requires no source credentials and does not process images. See [ADR 0084](../docs/adr/0084-explicit-observation-source-bootstrap.md).

Inspect status without reading image data:

```sql
SELECT * FROM spherex_index_status();
SELECT release, count(*) AS partitions,
       count(*) FILTER (WHERE published_scan IS NOT NULL AND scanning IS NULL) AS finished
FROM spherex_partitions GROUP BY release;
SELECT prefix, cursor IS NOT NULL AS resumable, error
FROM spherex_partitions WHERE error IS NOT NULL;
```

`complete` requires both release listings and every finished partition to be no more than seven days old. `published` counts partitions with visible metadata, including partially bootstrapped partitions; it is not a completed-partition count. Positive queries can run during bootstrap, but dates/counts can omit unindexed exposures. Empty incomplete/stale queries fail with unknown coverage. An explicit analysis refresh retries live discovery and uses the index as fallback when the live query fails. Objects whose indexed ETags changed must be reindexed before processing; the worker never combines stale WCS metadata with changed bytes.

After deployment, a production-only one-minute Cloudflare cron checks for missing, unfinished, or day-old metadata. It starts a private `index` instance for at most ten pages / 600 seconds. A 15-second watch coalesces ticks and stops the instance on completion. The local hardening change arms recovery before startup and expires the claim after 900 seconds, including startup time. Capacity failures clear the claim and retry on a later tick. It shares the application's ten-container cap with region workers and spectra; metadata backfill can reduce image throughput. Development has no scheduled indexing; use the CLI against its database. The initial full-archive scan may take many batches and adds S3 request, transfer, Neon, and container costs. No image processing is scheduled.

The November 15 implementation applied the additive migration and seeded metadata in Neon, but has not deployed the cron, worker image, or application. See [the dated implementation record](../docs/development.md#s3-observation-index--november-15-2026) and [ADR 0082](../docs/adr/0082-s3-observation-index.md).

## Source Cache

Completed source cutouts and SHA-256 hashes may be reused from `.tmp/atlas-cache/` in the processing environment. Cache identity includes upstream revision/ETag, field geometry, wavelength-independent inputs, and processing version. Validate size and digest on hits; corrupt and incomplete entries are replaced. A filesystem lock protects access and least-recently-used eviction, with a 2 GiB cap. Container-local storage is disposable; durable source and processed assets live in the private `main` bucket.

Remote FITS sections use a separate ETag-keyed in-memory block cache: 1 MiB per block, up to four blocks per source and four retained sources, for at most 16 MiB of cached blocks per container. This bound does not include FITS arrays or other worker memory and does not replace the per-request input budget.

Explicit refresh retries live discovery with the current published metadata index as fallback; retries reuse the request's frozen inventory and accumulated resource accounting. Caching does not establish source freshness beyond the recorded inventory and ETags.

## Atlas Products

Current on-demand products are grouped by the request’s region UUID, then its unchanged request/inventory-derived 24-character version ([ADR 0063](../docs/adr/0063-region-storage-prefixes.md)):

```text
regions/<region-id>/<version>/sources/<assessment-id>/source.fits
regions/<region-id>/<version>/sources/<assessment-id>/<wavelength>/fragment.fits
regions/<region-id>/<version>/snapshots/<snapshot-id>/aligned.fits
regions/<region-id>/<version>/snapshots/<snapshot-id>/a/...
regions/<region-id>/<version>/tiles/<sha256>.png
```

Only `regions/<region-id>/<version>/` paths are supported. The historical version-root migration utility was retired with the authorized November 15 reset; recreate data through explicit region requests instead. Preserve the private `main` bucket and current schema. See [ADR 0095](../docs/adr/0095-retire-historical-data-adapters.md).

Assets are private. Published snapshot and tile routes validate UUIDs, object paths, asset membership, and committed-generation membership before reading storage. Shared PNG mappings remain limited to their version.

## Latest Valid Snapshots

A snapshot is a cumulative map, not a single exposure. Each valid pixel records its latest eligible source through the cutoff; newer holes retain earlier valid pixels. The timeline contains the selected request's committed snapshots. Snapshot-scoped observation evidence chooses the current containing generation or the newest matching historical generation, unless an explicit matching generation is requested. Revisions and source evidence remain immutable, and a refresh preserves the last good generation if it fails, is canceled, or produces no usable snapshot.

## Viewer API

The public region directory and request APIs are described in [Shared URLs and Interfaces](../docs/specs.md#shared-urls-and-interfaces). `GET /api/sky/map/catalog?request=<uuid>&snapshot=<uuid>` requires a request and returns one committed generation's full timeline: current by default, or containing the requested snapshot, preferring the current generation and then the newest matching historical generation. It never mixes refreshed and historical snapshots for the same date. See [ADR 0051](../docs/adr/0051-generation-scoped-timelines.md). `/api/sky/snapshots/<uuid>` and `/api/sky/tiles/<uuid>/<resource>` serve committed on-demand products.

The local comparison catalog at `GET /api/sky/region-requests/<request-id>/comparisons?snapshot=<uuid>` lists up to 100 snapshots from compatible current published requests. An optional `compare_snapshot=<uuid>` is separately checked against any compatible committed generation and returned as nullable `requested`, including historical or out-of-list choices. These reads do not merge timelines or start processing. `GET /api/sky/region-estimate?coverage=1&cached=1&ra=...&dec=...&size_deg=...&freq=...` returns at most 20 exact-field/wavelength published results without querying IRSA. These routes are local changes; see [ADR 0080](../docs/adr/0080-compatible-cross-request-comparison.md) and [ADR 0081](../docs/adr/0081-cached-results-during-archive-outages.md).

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

The interactive viewer creates requests in Analysis mode. The worker can be run separately using `just worker`. See [local development](../docs/development.md#on-demand-region-controls) for controls, deployment configuration, and service lifetime. Python dependencies remain locked in `uv.lock`.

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

## On-Demand Spectrum

`spectrum.py` measures one sky position in every DR1/QR3 exposure that covers it (PSF-fitting photometry, variance weighting, FLAGS masking). `worker.py --serve` exposes it as `GET /spectrum?ra=&dec=&start=&end=` on the container's port 8080, next to `/health` and `/wake`. It writes nothing to Postgres or the bucket. Requests matching more than 120 exposures return HTTP 400 with shorter-range guidance, without publishing a truncated spectrum. Indexed discovery intervals are half-open so a boundary observation is included once. Every accepted exposure discovery returns is counted once, as a point, `masked`, `edge` (position within 10 pixels of the detector edge) or `failed`, so `covering` always equals their sum. At most two spectra run per container and a third gets 429. The Worker uses its own instance (`spectrum`). The local spectrum engine is 9 (edge-cache version `v11`) and queries live DR1/QR3 exposures, with Neon fallback on live failure. Incomplete-empty metadata and changed ETags return errors rather than unsupported zero-coverage replies. Positive partial results carry `index_complete:false`, show an index-building notice, and are not cached. Region processing uses version 11 independently. Replies with any failed exposure read are not cached, so subsequent requests can retry incomplete measurements. The browser bypasses its own HTTP cache while eligible replies can still use the one-hour edge cache. Every reply carries an `engine` number (`ENGINE` in `spectrum.py`, `SPECTRUM_ENGINE` in `src/lib/atlas/spectrum.ts`); bump both together when the measurement or reply shape changes, and the site answers 503 "updating" until the container runs the matching image. Local Cloudflare development uses Containers by default. To explicitly try it without Containers, run `uv run --locked python src-worker/spectrum_server.py 8765` and start the app with `VITE_SPECTRUM_PORT=8765 bun run dev`. To test the real image, run `docker build -f src-worker/Dockerfile -t tekong-worker-spectrum .`, start it with `-p 18080:8080 -e DATABASE_URL=postgresql://x:y@127.0.0.1:1/z`, and request `/spectrum`. A spectrum of 46 exposures took about 60 seconds on a laptop. See [ADR 0074](../docs/adr/0074-on-demand-spectrum-in-container-server.md) and [the specification](../docs/specs.md#on-demand-spectrum).

`/api/sky/spectrum` is the one explicit, bounded exception to the rule below that no public GET downloads or processes raw FITS. For one position it reads 21 x 21 pixel sections of IMAGE, VARIANCE and FLAGS plus the headers and the EPSF and wavelength tables from at most 120 exposures over anonymous S3 range reads, not whole image planes, and keeps nothing. It is bounded by the two-spectra cap per container, the 125-day span and input validation, and repeats come from a one-hour edge cache; there is no per-visitor budget. Unlike the processing that [ADR 0068](../docs/adr/0068-region-exposure-playback.md) rejected, it produces one small JSON answer rather than browsable imagery, and it cannot touch region requests, generations or the bucket.

Container pool: `region-0` through `region-7` are eight reusable region/product Durable Object slots (`WORKER_LIMIT` in `src/lib/atlas/worker-pool.ts`). `index` and `spectrum` use separate identities on the same `WORKER` class; `maxInstances: 10` in `cloudflare.config.ts` leaves them capacity alongside all eight processing slots. The spectrum instance still allows two concurrent measurements. All roles use the same container image, and the two-minute idle timeout remains. See [ADR 0101](../docs/adr/0101-eight-region-slots-in-ten-container-pool.md) and [naming cutover operations](../docs/development.md#container-instance-names). This capacity change is local, not deployed.

FLAGS mask: `BAD_BITS` in `spectrum.py` is the imagery mask `QUALITY_BAD_MASK` in `inspect_fits.py` plus bit 23 and minus bit 29, on purpose, and `tests/test_spectrum.py` pins that relationship. The QR3 FLAGS header (`MSKN`/`MSKD` keywords, read from an `l2b-v27` exposure on November 14, 2026) names bit 23 `GHOST_FPA`, "Affected by a bright source on another detector". Ghost light adds directly to a measured flux, and bits 22 (`GHOST`) and 24 (`GHOST_EXT`) are already masked in both sets, so the spectrum masks all three; imagery leaves 23 in to avoid holes. The same header defines no bit 29, so leaving it out changes nothing for current QR3 data; revisit if a later release defines it. The 5% systematic and scatter figures were measured with this mask.

## Integrated Candidate and Exposure Work

The November 15, 2026 local implementation separates candidate jobs from region loading under [ADR 0093](../docs/adr/0093-on-demand-candidate-searches.md); it is not deployed. Region loading prepares bounded individual-exposure previews only. `worker.run_previews` supervises that pass with a 600-second cap and a 120-second publication reserve. It checkpoints at 2, 4, 8, and the final usable count, sampling earliest/latest sources and the largest remaining time gaps, up to 12 attempted sources. Two usable frames suffice for playback; no candidate is needed.

## Candidate Detection

Apply [the candidate-job migration](../migrations/20261115113433_candidate_jobs/migration.sql) and deploy the compatible container before admitting candidate products. Drain old workers first. No new service, binding, or secret is required. The existing `just worker` and Container supervisor drain both queues within the shared ten-instance cap.

Analysis → Motion Candidates → Run Candidate Search submits an independent product bound to one published generation. `candidate_worker.py` verifies its persisted inventory fingerprint and each selected source ETag, then extracts, links, ranks, checks known objects, and uploads bounded candidate cutouts. It never rediscovers sources. A new generation stores its immutable source inventory; historical backfill copies only a matching request fingerprint. Unverifiable or incompatible generations must be loaded again.

Candidate runs and rows publish atomically with the ready product reference under the product lease. Failed/canceled/limited attempts leave imagery and previous committed candidate evidence unchanged. Retry preserves source identity and accumulated budgets; Start Again resets attempt budgets but retains the generation and inventory. Completed products remain immutable. Candidate jobs use `candidate_version` from `processing-version.json` (3.0.0), independently of image product version 2. Admission hashes, retry validation, and worker dispatch must agree. A terminal older-version job offers a new explicit search; its historical evidence remains readable. Public quotas and the existing 8 GiB input, 2 GiB output, and 30-minute attempt limits apply. Candidate computation also checks its 600-second scientific deadline; the supervisor enforces the attempt wall-clock bound.

A complete/incomplete run or a too-few-frames skip is a committed result. Other processing failures and limits remain recoverable product states. The status endpoint reads only; it cannot start work. General exposure playback selects the generation-owned preview-only record, while candidate APIs select only ready independent jobs; inline evidence is retired. See [Candidate Detection](../docs/specs.md#candidate-detection). Synthetic evaluation helpers remain in `tests/candidate_evaluation.py`.

Detector 3.0.0 consumes the fragment's propagated variance, fits an approximate integrated Gaussian plus background, and excludes failed, boundary, rank-deficient, or poor-residual fits before registration/linking. Stored summaries count rejected centroids. A band-intercept motion fit screens wavelength/time confounding, a baseline-aware velocity tolerance replaces the fixed common-motion floor, and repeated stationary counterparts screen chains of different stars. Search-size significance remains a nominal noise screen, not a calibrated false-discovery rate. The 150-frame/200,000-seed bounds remain. Drain old workers and deploy matching app/Container versions before admitting the new detector. This local change needs no additional migration, secret, dependency, or preprocessed images. [ADR 0100](../docs/adr/0100-uncertainty-aware-motion-candidates.md) and [the accuracy study](../docs/research/motion-candidate-accuracy.md) document the model and frozen-image benchmark commands.

## Candidate Exposure Cutouts

Candidate investigation retains measured registration corrections and a fixed north-up/east-left grid, with one shared brightness stretch, exact observation times, and measured/fitted position markers. At most 200 candidates receive bounded PNG strips with at most 12 exposures and 640 pixels per frame; missing evidence is explicitly unavailable. General region playback is a separate product and does not require a candidate. Both products remain private, generation-owned evidence under the region/version prefix. The storage migration validates and rewrites candidate cutout and exposure-summary keys alongside source/snapshot references, and rechecks committed destinations before deleting legacy keys. See [ADR 0058](../docs/adr/0058-candidate-exposure-cutouts.md) and [ADR 0068](../docs/adr/0068-region-exposure-playback.md).

## DR1 And Availability Rollout

The November 14, 2026 implementation added DR1 wide/deep images alongside QR3 under [ADR 0076](../docs/adr/0076-dr1-and-qr3-image-discovery.md), and the November 15 production baseline contains version 8. Old cached generations remain readable, while new identities prevent QR3-only empty results from being reused. The browser availability lookup in [ADR 0077](../docs/adr/0077-coverage-aware-region-selection.md) reads metadata without launching a worker; it cannot guarantee usable narrow-band pixels.

The [November 14 local loading run](../docs/development.md#dr1-and-qr3-loading--november-14-2026) published and displayed separate DR1 and QR3 periods of the same field, each with a working two-date timeline. DR1 latest coverage was 44.47%; QR3 was 98.57%. Optional DR1 detection did not complete within its allowance, while imagery publication remained successful. This local run does not establish a mixed-release generation, a fresh production generation, or full-sky usability.

The Analysis panel's Regions tab opens request details with live observation progress. The worker's existing `counts.detecting` flag identifies candidate search while the request is publishing; the UI must not present 100% processed observations as overall completion. Published timeline/coverage and candidate outcomes remain generation-scoped. New browser requests choose fixed available-date endpoints; no worker, storage, or request-body changes are required. See [the Analysis workflow specification](../docs/specs.md#region-request-guidance).

The [November 14 five-target local run](../docs/development.md#five-suggested-target-fields--november-14-2026) published two real snapshots for each suggested field while exercising five concurrent development containers. All fields retain partial coverage; three optional searches were interrupted. This does not establish all five object detections, production concurrency, or fresh production processing.

Whole-image TAP/SIA spectral bounds are discovery hints: their overlap with a preset does not imply wavelength-selected pixels inside the requested sky footprint. The local April 20, 2026 DR1 example at RA 112.916163°, Dec −17.741791° has approximately 1.0195–1.0637 µm pixels in a 0.3° field, so both current 0.910/0.931 µm presets correctly reject that exposure. Preserve this rejection instead of weakening the mask or displaying other wavelengths under the chosen preset. The Analysis form labels metadata results as candidate dates and explains the distinction before submission.

A retry or lease claim/reclaim drops the transient `counts.detecting` marker without resetting durable budgets or the frozen inventory. The UI requires both `state=publishing` and that marker to label candidate search. This prevents an interrupted optional search from leaving a misleading phase on resumed image processing. Rebuild the Container image to apply the worker fix. The local image was rebuilt after the five-target run drained on November 14, 2026; cached imagery remained available. This does not establish production rollout.

Availability and counts query live IRSA first, with the Neon observation index as fallback, before starting a processing worker. Missing, incomplete-empty, stale-empty, or failed lookups leave dates unknown; the UI offers Retry Availability or cached Regions. Positive partial results carry an index-building notice and can omit other observations. Per-pixel calibration and quality checks still happen on demand. The new source provider does not weaken masks or rewrite historical imagery.

## Live Discovery With Index Fallback

The current implementation tries live IRSA first for observation dates, counts, region discovery, and DR1/QR3 spectra. Live failures, timeouts, and malformed replies fall back to published Neon metadata for the whole query; successful empty replies remain empty, and worker inventory overflow is not hidden by fallback. The Analysis form identifies indexed fallback and preserves incomplete-index warnings. Image bytes still come directly from S3 on demand, and index maintenance remains independent. New runs use processing version 11; spectra use engine 9 / cache v11. Historical cached generations remain readable. These changes are local and have not been deployed by this task.

## Refreshing The Development Container

After changing Python worker code or `src-worker/processing-version.json`, restart `bun run dev` so Cloudflare rebuilds its development Container image. Frontend hot reload alone can leave an older Python image running. A compatible request rejected by an older worker now reports that the processing worker is updating, rather than a generic failure. Restart the development app and retry that request; requests recorded under a genuinely older scientific version still require Regions → New Region → Load Region. Retain the database and storage volumes when restarting.

## Navigator Exploration Tools — November 15, 2026

The local viewer adds Compare Two under individual exposure playback: a normalized display mean and signed difference on overlapping valid pixels. It reads the existing committed sprite only; no worker work, image backfill, or region-processing version change is required. These operations are qualitative eight-bit visual aids, not calibrated coaddition/subtraction. See [ADR 0085](../docs/adr/0085-visual-exposure-arithmetic.md).

Spectrum engine 9 expands discovery to DR1 and QR3, deduplicates repeated observation/detector revisions, and returns a canonical public source ID and release for each measured point. Deploy the matching engine-9 container and cache-v11 reader together; historical spectrum cache entries are not reusable. The unchanged service still limits requests to 125 days and 120 exposures, uses two concurrent slots, and does not write durable image products. Position picking does not submit measurements until the user presses Plot; switching wavelength/time plot tabs reuses the returned answer. Date and position controls remain disabled while that read finishes, because a browser abort does not cancel Python work. Closing the panel or changing the timeline retains an in-flight read for the same request. The time plot reuses returned points rather than making extra FITS reads. WCS-WAVE wavelength labels are approximate visualization values, and the empirical five-percent error allowance has not independently validated DR1 flux calibration. No guarantee of all 102 channels or a target detection is made. See [ADR 0086](../docs/adr/0086-position-spectra-and-time-exploration.md).

These additions remain local and have not been deployed by this task.

## On-Demand Scientific Products

The separate product worker implements DR1 cube cutouts, false-color RGB products, and calibrated differences between independent Level 2 exposures. `product_worker.py` dispatches the implementations in `spectral_products.py` and `calibrated_difference.py`; these requests have product version `1` and share the existing Container pool, admission quotas, leases, and bounded ledger with region jobs. Apply `migrations/20261115085751_last_shen/migration.sql` through the normal migration runner before starting the matching worker and admitting product jobs. The migration and worker were exercised locally on November 15, 2026; production was not changed. Coordinate any shared-environment rollout and drain incompatible workers first. See [ADR 0087](../docs/adr/0087-on-demand-scientific-product-jobs.md), [the product specification](../docs/specs.md#on-demand-scientific-products), and the [local execution record](../docs/development.md#scientific-product-development--november-15-2026).

Retries retain frozen input identities and accumulated usage, up to three claims, but may repeat source reads because per-channel intermediate checkpoints are deferred. An explicit Start Again for a terminal nonready request clears its inventory, counts, and attempts, retains the attempt history, and consumes a new admission; successful products remain immutable. Cancel revokes shared work's lease. Uploads use private `products/<product-id>/<lease-token>/` keys and become readable only after a fenced publication. Do not use private object keys as public URLs.

The cube reads released DR1 FITS tiles and keeps all 102 planes on a TAN grid, with two known blank planes. RGB uses a completed cube and common valid pixels. A difference samples bounded, distinct individual exposures from two date windows, checks the matching CWAVE/CBAND calibration and embedded WCS-WAVE tables, subtracts zodiacal/background models, and cross-convolves the PSFs before writing B−A and marginal statistical variance. Neighboring output noise is correlated, and calibration, background, and PSF systematics are not fully modeled. These are not confirmed detections. See [ADR 0088](../docs/adr/0088-official-spectral-cube-visualization.md) and [ADR 0089](../docs/adr/0089-calibrated-epoch-subtraction.md).

## Production Reliability Corrections — November 15, 2026

The November 15 production reliability release uses region version 13 and image-product version 2, retaining immutable historical readers. Detector 3.0.0 has its own candidate-product version under [ADR 0100](../docs/adr/0100-uncertainty-aware-motion-candidates.md); see the [rollout record](../docs/deployment.md#production-reliability-rollout--november-15-2026). Before uploading, drain active region/product work and index/spectrum containers, then deploy matching application and image before reopening admission. These corrections need no schema migration; the deploy recipe still checks the migration ledger.

Every normal metadata batch now checks the bundled twelve example source hints and six detector siblings (72 possible header records) before scanning pages. It only verifies missing keys in unfinished partitions. All objects receive fresh HEAD and ETag-conditioned bounded header checks; this prepares metadata only, never imagery. The catalog stays incomplete until normal enumeration finishes. A reset no longer requires a manual example bootstrap. Explicit `--sources` remains available for an operator's separately verified keys.

Candidate detection retains extraction/linking bounds, then budgets catalog association and up to 180 seconds of inspection rendering separately, with final publication reserved inside the overall 30-minute allowance. Source revisions and lease checks still apply to every phase. Monitor candidate cutout availability separately from a ready job or incomplete linking result. Do not classify an unanswered known-object query as an absent object.

Subtraction masks pixels outside each selected calibration zone and reports source/pair exclusion counts by reason. Native floats, quality masks, per-pixel wavelength calibration, independent epochs, registration, and PSF/overlap gates remain mandatory. A valid empty result can require different dates, channel, or position; retrying identical masked pixels does not recover them. Publication uses inventory-wide display bounds for the cumulative PNGs, leaving FITS values unchanged.

See ADRs [0096](../docs/adr/0096-prioritize-example-observation-metadata.md), [0097](../docs/adr/0097-mask-calibrated-psf-zones.md), and [0099](../docs/adr/0099-inventory-wide-display-ranges.md). Four fresh production regions completed. R Draconis viewer checks used existing version-12 imagery. The user retained public quotas and deferred fresh R Draconis, candidate-evidence, and subtraction processing; do not represent these deferred jobs as validated.

Gaia partner queries omit the remote magnitude sort to avoid a measured full-query timeout. The returned bounded subset is sorted locally; truncated overlays say that only 600 sources are shown and suggest a closer zoom. Both mode walkthroughs explain this sampling and service-unavailable behavior.
