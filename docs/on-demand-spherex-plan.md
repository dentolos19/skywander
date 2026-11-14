# On-Demand SPHEREx Integration Plan

Date: November 9, 2026, Asia/Singapore.
Status: The on-demand viewer, APIs, Python worker, and Cloudflare Container configuration were deployed on November 10, 2026. The first production request reached Ready on November 11 in Asia/Singapore, processing 16 observations into one published snapshot with 24.56% valid-pixel coverage. Browser imagery/timeline display and five-way concurrent processing remain unverified. See the [cutover record](deployment.md). The hosted Atlas Generation workflow was disabled, and its GitHub Actions workflow and catch-up integration were removed.

## Direction and Confirmed Preferences

Replace fixed-field SPHEREx generation with processing requested from the sky viewer. Compatible on-demand generations remain reusable; inventoried historical preprocessed products were removed at cutover and are not served by the app. “On demand” means discovery, FITS processing, and publication begin after a request; visitors consume the resulting cache rather than running astronomy processing in their browsers.

The user confirmed:

- Use the existing private Neon S3-compatible `main` bucket and retire `atlas` after a coordinated cutover. Creating or migrating to AWS S3 is unnecessary. See [ADR 0052](adr/0052-private-main-bucket.md).
- An uncached request may take several minutes. Show background progress and let the visitor continue exploring.
- Run the on-demand Python processing worker in Cloudflare Containers.
- Process independent regions in separate containers, with no more than five containers at once.
- Keep the app public without accounts, with shared active requests and cached regions available in the Regions tab of Analysis.

The product contract is [ADR 0035](adr/0035-on-demand-spherex-regions.md). The user rejected GitHub Actions as the image-processing backend; [ADR 0036](adr/0036-on-demand-python-jobs.md) retains the prior proposal for history, and [ADR 0037](adr/0037-remove-actions-image-pipeline.md) records the removal. The chosen execution design is [ADR 0038](adr/0038-cloudflare-region-worker.md), amended by the five-slot pool in [ADR 0046](adr/0046-bounded-worker-pool.md).

## Research Findings

NASA's upstream bucket is `nasa-irsa-spherex` in `us-east-1`. IRSA documents anonymous access without credentials or upstream data egress charges. Our compute, cache storage, database, and delivery still have costs. Its cloud page lists QR2 paths; the newer archive guide and a bounded unsigned listing also establish QR3 availability. Use SIA's returned cloud location instead of constructing filenames. [IRSA Cloud Access](https://irsa.ipac.caltech.edu/cloud_access/), [SPHEREx Data Access](https://caltech-ipac.github.io/spherex-archive-documentation/spherex-data-access/).

**Discovery remains separate from downloading pixels.** The documented S3 layout is organized by release, planning period, processing version, and detector. It is not a sky-coordinate index. Research found no documented SPHEREx image-footprint Parquet catalog suitable for replacing SIA; the Parquet products listed for other missions are not SPHEREx image indexes. Use bounded SIA2 discovery first. A future local spatial index would be a separate project, requiring authoritative footprints, updates, and revision handling.

SIA2 supports spatial, wavelength, collection, and time constraints, returning image footprints and `cloud_access` locations. `POS` tests footprint intersection, so an image center need not fall inside the selected region. `BAND` uses meters and matches an image's wavelength range, not necessarily the wavelength at every selected pixel. On-demand discovery queries the fixed union of `spherex_dr1`, `spherex_dr1_deep`, `spherex_qr3`, and `spherex_qr3_deep`, deduplicates matching source revisions, and retains their actual collection provenance. Users do not need to select a collection. Newly released data can lag SIA indexing. [IRSA SIA2](https://irsa.ipac.caltech.edu/ibe/sia.html), [SPHEREx Data Access](https://caltech-ipac.github.io/spherex-archive-documentation/spherex-data-access/).

Level 2 FITS images are approximately 70 MB each, with calibrated image, flags, variance, zodiacal model, PSF, and WCS-WAVE extensions. Wavelength varies across detector pixels. WCS-WAVE is visualization grade; science analysis uses CWAVE/CBAND calibration products. Keep the existing spectral calibration path and quality rules. Byte-range cutouts can reduce transfer, but their actual cost depends on file layout and requested sections. A matching footprint can still produce no usable pixels in the chosen narrow wavelength interval. [SPHEREx Data Products](https://caltech-ipac.github.io/spherex-archive-documentation/spherex-data-products/).

Bounded research probes on November 9, 2026 returned QR3 SIA metadata and unsigned FITS HEAD responses advertising byte ranges. The [one-row deep-field query](https://irsa.ipac.caltech.edu/SIA?COLLECTION=spherex_qr3_deep&POS=CIRCLE%20270%2066.5607%200.01&MAXREC=1&RESPONSEFORMAT=CSV) returned a QR3 cloud location; HEAD on that object reported 65,856,960 bytes. `MAXREC=1` deliberately does not establish inventory completeness. Those probes alone establish upstream accessibility for those examples, not successful processing, latency, or cost.

## Local Implementation and Reuse

| Area         | Reuse                                                                                                                      | On-Demand Behavior                                                                                         |
| ------------ | -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Viewer       | Persistent Aladin instance, ICRS coordinates, AIT/SIN projections, celestial overlays, keyboard selection, house controls. | Region selection and a cached-region overlay/list.                                                         |
| Discovery    | `src-worker/discover.py`, bounded SIA requests, and frozen refresh inventories.                                            | Validated dynamic geometry, all four DR1/QR3 collections, dates, and wavelength.                                   |
| Source Reads | `src-worker/inspect_fits.py`, cloud-location validation, unsigned S3 sections, retained calibration evidence.              | Store accepted bounded source cutouts in the private cache and keep both endpoint configurations separate. |
| Processing   | `src-worker/atlas.py`, `align.py`, `wavelength.py`, `snapshots.py`, `hips.py`.                                             | Process one requested region; retain masks, variance, wavelength, exact times, and provenance.             |
| Publication  | Session locks, immutable version-rooted assets, shared PNGs, uploads before database visibility.                           | Associate committed snapshots with request and region; fence publication by the current job lease.         |
| Catalog      | Existing Postgres and snapshot/tile APIs.                                                                                  | Scope selection and timelines by request so same-day regions remain independently available.               |
| Jobs         | Locked Python dependencies and shared scientific modules.                                                                  | Durable request records and an on-demand queue-draining Python worker hosted in Cloudflare Containers.     |

The existing bucket is **Neon S3-compatible storage**, while NASA's source bucket is AWS S3. Keep separate clients: anonymous NASA source access and authenticated private publication. Never send private cache credentials to the source host or browser.

The former fixed-field orchestrator and its bookmark updates are retired under [ADR 0044](adr/0044-retire-preprocessing-paths.md). Stable geometry and request identities let equivalent clicks reuse on-demand work without changing historical data.

## Visitor Flow

1. In SPHEREx Analysis mode, **Analysis → New Analysis** opens the grouped SPHEREx region form with geometry, UTC observation dates, and wavelength, plus readable request progress and recovery actions. Pick On Map activates region selection, and Use Current View copies the map center and field of view (up to 1°). Clicking or tapping sets the center; Enter uses the map center. Escape cancels. Identify Object and region selection are mutually exclusive.
2. Show a small square TAN footprint, its ICRS center, angular width, UTC date range, and wavelength preset. The initial width is 0.3°, with an allowed range of 0.05°–1°. Let users edit the center and width without precision pointer dragging.
3. **Run Analysis** first checks for an exact compatible cached request. A hit opens immediately; an in-progress match attaches to the same job. Otherwise show Queued, Finding Observations, Reading Data, Processing, and Publishing stages. Center the camera on an explicitly opened request, with a field of view twice its requested width and a 0.1° minimum; passive updates leave the camera alone. During processing, use counts, not invented percentage or finish-time estimates. Before submission, [ADR 0064](adr/0064-pre-submit-photo-count-and-time-range.md) adds a photo count and a time range measured from local runs.
4. When ready, select that region's SPHEREx snapshot and timeline, keeping the reference sky usable throughout. Source-observation evidence and scientific snapshot metadata remain available through scoped APIs; the viewer no longer includes a separate snapshot-details drawer or viewport-coverage estimator.
5. **Analysis → Regions** lists shared Processing requests first and Cached imagery next, with each cache entry’s available date count; recent Failed / Canceled work is initially collapsed and expandable. Layers and Analysis share a panel anchor above the toolbar's left edge, with a maximum width of 384px, a close control, and viewport-constrained scrolling. Selecting active or failed/canceled work frames it and opens its status; selecting cached imagery opens its dates and timeline. Visitors can cancel an active shared job from Processing or the selected region details; the interface says that this stops work for everyone. Refresh the directory while analysis mode is active, even when its panel is closed. **Layers → Cached Regions** toggles highlighted published footprints. The list provides a keyboard-accessible equivalent of those highlights. Actual valid-pixel coverage can be smaller than the requested footprint. Legacy stored products are not automatically included in the on-demand directory.
6. Refresh is explicit and on demand. Keep the last published revision visible while a refresh runs or fails; cached data is not automatically the latest archive inventory. New browser requests default to an archive-matched date for the selected region and wavelength. Analysis groups sky-region coordinates and width, UTC observation dates, and wavelength, with readable progress and recovery actions. New Analysis and Regions share the Analysis panel; request details replace the directory list, with bounded scrolling below the fixed heading and tabs. Limit messages identify the observation, transfer, output, or time boundary that stopped work.

Generate the selected footprint on the celestial sphere from the same TAN geometry used by processing. Query a conservative spherical cap enclosing the square, then crop/reproject precisely. Handle RA wrap, poles, invalid off-projection clicks, and both projections. Do not turn a screen rectangle into a naive RA/Dec box. Pending outlines belong to the current request UI; the shared Cached Regions overlay contains only committed imagery. Empty requests do not become cached image regions.

Initially display one cached region's imagery at a time. Hide the timeline until that request has published snapshots. The cached-region overlay shows published footprints from the paginated directory. Cross-region mosaic blending, freehand polygons, and bulk tile preloading are outside this version. Keep bounded per-region image loading; do not preload imagery for every outlined region. [ADR 0040](adr/0040-public-region-directory.md) records the shared public directory.

## Data Flow

```text
Aladin Selection → Cloudflare API → Postgres Request/Cache Lookup
                                     │ Miss or Explicit Refresh
                                     ▼
                 Durable Object Pool Wakes Up to Five Containers
                                     ▼
                        Python Worker Claims Durable Jobs
                           │ SIA2: Footprints and Metadata
                           │ NASA S3: Anonymous FITS Sections
                           │ Existing Calibration/WCS/HiPS
                           ▼
                       Private main Bucket → Commit Snapshot Rows
                                     ▼
                     Region Catalog → Existing Tile Proxy → Aladin
```

Cloudflare serves validated APIs, status, catalogs, and assets. A fixed pool of private Durable Objects wakes and supervises up to five Python Containers, which handle astronomy processing outside the viewer's HTTP request. Each container handles one region at a time; excess jobs remain in Postgres. Durable Object alarms provide a mechanism to resume supervision of outstanding work. Containers require a Workers Paid plan. [Cloudflare Containers](https://developers.cloudflare.com/containers/), [Durable Object Alarms](https://developers.cloudflare.com/durable-objects/api/alarms/).

### Request and Cache Records

Use additive Drizzle migrations and matching Python SQL:

- `atlas_regions`: UUID, unique canonical geometry hash, geometry containing center, angular width, pixel scale, exact requested footprint, and creation time.
- `atlas_region_requests`: UUID, region FK, normalized scientific request hash and parameters, state and counts, frozen inventory, lease token and expiry, attempts and attempt history, bounded public error, timestamps, and current published generation pointer. States distinguish queued, active processing stages, ready, empty, failed, limited, and canceled.
- `atlas_region_generations`: UUID, request FK, completed inventory fingerprint, immutable snapshot IDs, safe source evidence, and creation time. A generation can reuse unchanged snapshot IDs from earlier refreshes. Atomically update the request's current-generation pointer only after all required objects and snapshot rows exist. Earlier committed on-demand snapshots remain addressable by their request and snapshot IDs. Historical preprocessed snapshots are neither registered in the directory nor served by the app.

The unique request hash includes geometry, the four DR1/QR3 wide/deep collection union, absolute date interval, wavelength limits, pixel scale, and processing/quality version. Freeze relative date inputs at submission. Keep raw source IDs and revisions in the inventory fingerprint; a refresh can change the inventory without mutating old snapshot IDs. Canonicalize equivalent RA values and numeric representations without silently moving the selected field. Derive the processing namespace from the stable full request hash **and** completed inventory fingerprint: the previous atlas fingerprint omitted dates and source ETags, so geometry alone would mix incompatible inventories and checkpoints.

A ready exact match reuses its current generation. Refresh obtains a new fenced attempt on the same scientific request, performs fresh discovery, freezes the complete inventory, and leaves the previous generation available. Retries reuse that frozen inventory. Do not assume a nearby or containing cached region is equivalent across grids, dates, or processing rules.

Version 5 persists `processing_version` in new request parameters and inventories. The API rejects recovery of older or untagged requests with 409 and New Analysis → Run Analysis guidance; workers reject incompatible jobs before reusing checkpoints. Run Analysis creates the current scientific identity while cached historical reads remain supported. Drain older worker versions before admitting jobs for a different scientific version, including the version-5 transition; the queue does not route between mixed versions. See [ADR 0050](adr/0050-versioned-region-jobs.md).

Build every generation from only its frozen inventory's exact source revision identities. Record observed source ETags in the inventory and check them when reading the source. A changed ETag changes the inventory fingerprint and therefore the atlas version, cutout, assessment, fragment, and snapshot-input identities without changing legacy uniqueness or IDs. A local checksum alone does not establish upstream freshness. The source FITS contains the visualization-grade WCS-WAVE calibration; separate science-grade CWAVE/CBAND calibration products are outside this implementation.

Read FITS sections through a separate ETag-keyed cache of 1 MiB source blocks, with at most four blocks per source and four sources retained. Its 16 MiB block-cache bound per container is distinct from total process memory and the 8 GiB per-request input limit.

Store verified cutouts and processed FITS/HiPS products in `main` under the existing version-rooted scheme. Reuse `<version>/snapshots/<snapshot-id>/...` and content-addressed tiles. Keep the validated source-cutout subpath under that version. Copy and verify any committed on-demand objects from `atlas` to the same keys before retiring that bucket. Catalog APIs expose app-owned URLs and sanitized source provenance, never private keys or arbitrary FITS headers. Store request provenance and the upstream metadata required to reproduce the result.

### HTTP Contracts

| Interface                                                | Contract                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/sky/regions`                                  | Validated `ra`, `dec`, `size_deg`, inclusive UTC `start_date` and `end_date`, and allowed `freq` preset. `200` for a ready hit; `202` with request/status URL for queued or existing work. No upstream URL, bucket, SQL, or command input.                                                                                                                                                                                                                                                  |
| `GET /api/sky/regions`                                   | Public `regions` and `next_cursor` for published variants with footprints, parameters, state, and snapshots; paginate beyond 100. `processing` contains at most 100 shared active requests, and `failed` contains at most 100 most recently updated failed, limited, or canceled requests, both with sanitized status/counts and last-good snapshots. Refreshing requests may appear in both active and cached lists. No full inventory, client identity, private keys, or tile preloading. |
| `GET /api/sky/region-requests/<request-id>`              | Stage, counts, public failure/empty/limit state, last good generation, and cache freshness. Status reads do not launch work.                                                                                                                                                                                                                                                                                                                                                                |
| `GET /api/sky/region-requests/<request-id>/observations` | Sanitized observation metadata, rejection summaries, and source links scoped to a committed generation, with optional validated generation ID and pagination offset.                                                                                                                                                                                                                                                                                                                        |
| `POST /api/sky/region-requests/<request-id>/retry`       | Rate-limited in production, idempotent requeue for eligible failed, canceled, or limited work, or wake for queued/expired active work; reuses fixed inputs, frozen inventory, and remaining budgets. Missing or incompatible processing versions return 409 with New Analysis → Run Analysis guidance.                                                                                                                                                                                                      |
| `POST /api/sky/region-requests/<request-id>/cancel`      | Same-origin anonymous cancellation marks active work canceled and revokes its lease, preserving inventory, counts, attempts, and the last good generation. Terminal and repeated requests are idempotent.                                                                                                                                                                                                                                                                                   |
| `POST /api/sky/region-requests/<request-id>/refresh`     | Explicit re-discovery under the same compatible scientific version; coalesces concurrent refreshes and preserves the last good generation. Missing or incompatible versions return 409.                                                                                                                                                                                                                                                                                                     |
| `GET /api/sky/map/catalog?request=<request-id>`          | Full current-generation timeline by default; an optional snapshot selects a complete generation containing it, preferring current and then newest matching historical. See [ADR 0051](adr/0051-generation-scoped-timelines.md).                                                                                                                                                                                                                                                             |
| Snapshot/Tile Routes                                     | Preserve immutable on-demand IDs, storage allowlists, streaming limits, and sparse transparent tiles. Require membership in a committed on-demand generation. Historical preprocessed assets are not served.                                                                                                                                                                                                                                                                                |

Shared URLs use `region` and `request`, alongside `snapshot`, `freq`, camera, projection, mode, and labels. On-demand snapshot links require their request identity; older fixed-field snapshot links no longer serve imagery. Reject mismatched explicit region/request/snapshot combinations with a clear recoverable state. Scope the catalog query, `chooseSnapshot`, slider dates, and wavelength switching to the selected request's published generation. Do not globally merge different regions' timelines.

Expose per-observation time, source ID and processing revision, detector, collection provenance, footprint, status, rejection reason, and source link when available through the scoped observations API. The snapshot metadata API supplies aggregate wavelength/bandwidth ranges and coverage. Omit unavailable values rather than inventing precision. Retain spectral maps in processed FITS; point-specific photometry or a new per-click spectral service is outside this version. Paginate detailed observation metadata. The current viewer does not present a separate snapshot-details drawer or calculate viewport coverage. “No observations,” “observations with no valid pixels at this wavelength,” “upstream unavailable,” and “work limit reached” are distinct outcomes.

### Background Execution and Recovery

Run the standalone Python queue worker in a fixed pool of up to five Cloudflare Containers controlled by separate Durable Object slots. The app commits a validated request before waking capacity through the private `wakeWorker()` helper. Preserve `atlas-regions` for the original slot and use `atlas-regions-1` through `atlas-regions-4` for the others. Start at most the capacity needed for outstanding work, capped at five. Each Container listens on port 8080: `POST /wake` starts its queue-draining thread and returns promptly, and `GET /health` reports whether it is busy, whether queued or expired-lease work is claimable, and the next unexpired lease expiry. These endpoints are for the trusted Durable Objects, not a public processing API. Each container processes only one job at a time; an idle slot must not keep running merely because another healthy worker has a job. Consume health and wake response bodies so idle container accounting can release them.

At startup, Python combines system trust with the Cloudflare runtime CA when supplied. For networks needing a separate gateway CA, development configuration alone may read the ignored `.tmp/gateway-local-ca.crt` public PEM and forward `ATLAS_DEV_CA_PEM` on each container start. Production configuration omits that binding, Docker excludes the local file, and certificate verification remains enabled. See [ADR 0045](adr/0045-development-container-ca.md).

Workers atomically claim durable rows with `FOR UPDATE SKIP LOCKED`, use expiring leases and a heartbeat on a separate connection, and fence state/publication updates by attempt token. Reuse existing publication locks; do not hold a database transaction during downloads. Recheck the queue at handoff/exit and preserve pending work under duplicate claims or races.

Expired leases become reclaimable, and failures remain visible and retryable. Each Durable Object uses alarms to supervise its slot and wake its Container again when needed; a retry requeues eligible work and invokes the same private wake path. While work remains, the supervisor checks every 30 seconds without a fixed queue-lifetime cutoff; it stops after three consecutive startup or health-check failures. Failed wake RPCs try unused pool slots within the five-slot limit. See [ADR 0049](adr/0049-active-worker-supervision.md). On idle, it may schedule a token-guarded check at the earliest unexpired lease within a 150-second recovery window, then stops the container immediately. The SDK's two-minute inactivity timeout is a fallback; do not continually poll an empty queue. Limit processing to three attempts and preserve each attempt's accounting. Hosted five-way concurrency and recovery have not been verified.

Canceling shared active work atomically marks it canceled and revokes its lease without deleting its prior generation or resetting inventory and resource accounting. The worker parent detects that loss on its roughly 15-second polling cycle, subject to database delay, and gives the child up to five seconds to stop before forcing termination. Publication is fenced so stale workers cannot publish. Retry of a canceled request uses the same frozen inventory and remaining budgets, with the same three-attempt cap. See [ADR 0042](adr/0042-public-region-cancellation.md).

Use application-level work/time budgets. A request that exhausts its budget is not marked Ready with silently truncated data. Publish a generation only after the complete bounded inventory is assessed. The current builder inserts daily snapshot rows incrementally: exclude those staged rows from both catalog and direct asset access until the fenced generation commit. Keep earlier committed on-demand generations accessible; do not expose historical fixed-field snapshots through the current routes. Preserve the last good cache on interruption or failure.

### Public Work Limits

If an active request has no updates for 120 seconds, Analysis offers a stalled-job Retry. Queued jobs retain their 30-second threshold. This uses the existing sanitized `updated_at` field; the retry API still requires an eligible queued row or expired lease. It does not expose or revoke healthy leases.

Current local processing limits ([ADR 0047](adr/0047-region-work-budgets.md)):

- Width 0.3° by default, with a 0.05° minimum and 1° maximum; fixed 6.2 arcseconds/pixel; at most 581 pixels/side at 1°.
- One existing narrow wavelength preset per request, initially `0.910um` or `0.931um`; no arbitrary broad spectral bands.
- Date-only inputs covering at most 31 UTC calendar days, normalized to a midnight-aligned half-open interval; at most 31 daily outputs. Start with a known useful historical interval rather than implying recent data must exist.
- At most 1,000 distinct source revisions **per complete request**, across both collections, not per batch. Enforce a cumulative 8 GiB input limit and 2 GiB output limit across retries, plus 1,800 seconds per attempt. Limited requests can Retry with retained inventory and accounting, or explicitly Refresh to rediscover and restart their allowance.
- Up to five active processors, each handling one job. Additional jobs wait in Postgres. In production, rolling quotas allow 10 attempts globally per 24 hours and three per client per hour; wake-only retries have separate limits of 20 globally per 24 hours and five per client per hour. Failed processing, refreshes, and retries consume their applicable quota; cache hits remain reads. Quota rejection includes `retry_at` and `Retry-After` for the UI to display the reset in local time. Same-origin checks apply to mutations.
- The trusted server build's `import.meta.env.DEV` bypasses these rolling attempt and wake quotas in development; clients cannot choose this behavior. Source, byte, time, and three-attempt limits remain active for every request. See [ADR 0043](adr/0043-region-quota-scope-and-reset.md).

These limits are not a cost guarantee. Operating cost and production capacity remain unmeasured. IP/session throttles do not replace global accounting.

## Implementation and Rollout

1. **Durable Requests and Publication**: Region/request schema, canonical identity, leases, quotas, generation associations, and the Python processing entry point were deployed.
2. **API and Worker**: Region/status/retry/refresh routes, the Cloudflare Container binding, and the five-slot Durable Object pool were deployed. The region migrations were applied; hosted five-way concurrency remains unverified.
3. **Region-Aware Viewer**: The deployed viewer includes Analysis selection, a public Regions directory for active and cached requests (now inside Analysis), Layers footprint highlights, and region-scoped timelines. Source evidence remains in the API rather than a viewer drawer. The preprocessed frame-pair frontend is removed; see [ADR 0041](adr/0041-retire-preprocessed-viewer.md).
4. **Cutover**: The hosted Atlas Generation workflow was disabled; its workflow file and catch-up hooks for fixed atlas **and moving-object** generation were removed. Seven obsolete tables and inventoried legacy rows and objects were removed, along with the `atlas` bucket. See [ADR 0052](adr/0052-private-main-bucket.md), [ADR 0053](adr/0053-retire-legacy-catalog.md), and the [cutover record](deployment.md).
5. **Rollout**: The November 10 deployment succeeded. The first production request completed with 16 observations and one published snapshot on November 11 in Asia/Singapore. Browser imagery/timeline display and five-way concurrency remain unverified; see the [cutover record](deployment.md).

Existing calibration and quality masks remain in force when a region has little coverage.

## Focused Acceptance Checks

- One real requested field publishes observation metadata and usable imagery; repeating it creates no duplicate job or source processing. A deliberate refresh preserves the prior immutable URLs.
- Two regions with the same wavelength/day remain independently listed, selected, and shareable. Cache overlays and timelines never imply unobserved pixels are covered.
- Refresh a region's inventory, then reopen an older snapshot link: its complete generation and exact selected ID remain intact, with one dot per available date.
- Retry, refresh, and worker execution reject missing or mismatched scientific versions without changing old checkpoints or the last published generation. New Analysis → Run Analysis starts the current version instead.
- After the last supervisor stops retrying, an expired active job exposes Retry in Analysis after two minutes without updates; the existing endpoint checks lease expiry and quotas.
- Up to five separate workers claim distinct jobs concurrently; a sixth stays queued until capacity frees. A healthy lease elsewhere does not keep an idle container running, and an expired lease remains recoverable.
- RA wrap, polar selection, AIT/SIN, off-map clicks, keyboard/touch selection, and Escape work without triggering Identify Object.
- Duplicate worker claims, expired leases, stale worker publication, or interrupted uploads preserve durable work and the last good generation. Retry requeues eligible work; Durable Object wake and alarm supervision resume it within the bounded attempt limit.
- Cancel active work from either control, confirm a stale worker cannot publish, and retry canceled work with its existing inventory and limits. Terminal and repeated cancellation retain the completed result.
- Complete empty discovery differs from provider failure and no valid spectral pixels. Overflow or request budgets cannot silently produce a complete result.
- Production mutation quotas return their reset time; trusted development builds bypass only rolling quotas. Source-host restrictions, per-job limits, asset allowlists, and committed on-demand snapshot links retain their contracts. A cold request cannot choose a private URL, storage key, shell argument, or quota mode.
- Both automatic fixed SPHEREx workloads are removed locally; cached reads do not start processing.

## Remaining Decisions and Limits

On November 9, a local on-demand request completed with real IRSA/NASA sources and local Postgres/S3Mock, publishing two dated snapshots with 90.13% and 98.57% coverage. The viewer reused the exact cached request and opened both timeline images and source evidence in the then-existing details panel. This preceded the five-slot pool and does not establish concurrent pool behavior. See the [local region record](development.md#local-on-demand-region-november-9-2026) for its parameters, recovery, and limits.

The storage provider, Cloudflare Container worker, Durable Object supervision, and tolerance for multi-minute jobs are settled. The implementation enforces fixed byte/time limits. Operating costs, browser display, broader scientific coverage, and five-way concurrent operation remain open.

No per-region latency, operating-cost ceiling, or production readiness is claimed. Existing scientifically invalid/absent pixels remain gaps, and cumulative snapshots remain temporal composites rather than instantaneous observations or confirmed motion.

## Context Reviewed

- [Image Pipeline](thread://01a11b95-eaee-7d13-8151-2b1ae841147c?hostId=local): Prior discovery failures, source caching, publication, and bounded-cell work.
- [Sky Viewer](thread://01a19f3e-e31c-79e0-9130-eea9c41acad0?hostId=local): All-sky defaults, projection switching, and reference imagery mirror.
- [Space Tekong](chatgpt-conversation://6aa17a15-ba78-83ec-b93b-4cd52bbd4577): On-demand SIA/S3 discussion; suggested FastAPI and Parquet assumptions were evaluated against current code and primary sources.
- [Current Specifications](specs.md), [Pipeline Operations](../src-worker/README.md), and related ADRs. The Notion project page was consulted; repository plans remain in this repository under the user's shared-context rules.

## Coverage-Aware Selection Update — November 14, 2026

[ADR 0076](adr/0076-dr1-and-qr3-image-discovery.md) expands the local version-8 image search to DR1 and QR3 wide/deep collections; [ADR 0077](adr/0077-coverage-aware-region-selection.md) adds geometry-based available-date and supported-wavelength guidance. These updates are not deployed. They supersede QR3-only and count-only assumptions in the original research while retaining bounded processing and calibrated pixel checks. The two existing presets remain the wavelength scope.

### Unified Analysis Workflow — November 14, 2026

Implemented locally, not deployed: Analysis contains New Analysis and Regions tabs. The new form uses fixed archive-matched date endpoints for the supported wavelength, a 31-day interval bound, and Run Analysis. Availability lookup must succeed before a new browser submission; failure exposes retry or a smaller-region path. Regions retains processing, cached, and failed/canceled lists and opens selected request details with stage, progress, coverage, timeline count, and candidate-search outcome. The existing request/retry/refresh contracts and five-slot worker pool are unchanged. See [ADR 0078](adr/0078-available-observation-dates.md) and [the current specification](specs.md#region-request-guidance).
