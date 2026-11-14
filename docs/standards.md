# Project Standards

## Region Request Contracts

The [on-demand plan](on-demand-spherex-plan.md) was deployed on November 10, 2026; its first production request reached Ready with one published snapshot on November 11 in Asia/Singapore. See the [cutover record](deployment.md). Scientific request identities must include geometry, absolute dates, wavelength, collection, pixel scale, and processing rules; inventories retain exact source revisions. Region-scoped publication must preserve immutable IDs and last-good generations, and a stale lease must never publish over a current worker. The user selected Cloudflare Containers for the Python worker; see [ADR 0038](adr/0038-cloudflare-region-worker.md).

Keep anonymous NASA S3 reads separate from authenticated private `main` writes. Validate mutation inputs, cumulative public work budgets, upstream hosts, and published asset membership. Never label overflow, partial assessment, upstream errors, or zero valid spectral pixels as a complete usable result. Cached outlines describe requested geometry unless explicitly labeled as measured coverage. Known gap: the on-demand spectrum (`/api/sky/spectrum`) has no cumulative or per-visitor work budget; it is bounded only by two concurrent spectra per container, the 125-day span, input validation and a one-hour edge cache. See [ADR 0074](adr/0074-on-demand-spectrum-in-container-server.md).

Work budgets permit at most 1,000 distinct sources, 8 GiB read, and 2 GiB uploaded per request across retries, with 30 minutes per attempt and three claims. A limited request may retry against the current remaining allowance without resetting its inventory or accounting; explicit Refresh rediscovers and resets that allowance. Keep production rolling quotas and the five-container cap separate. See [ADR 0047](adr/0047-region-work-budgets.md).

Same-origin cancellation revokes only an active request's lease, preserves its inventory, usage counts, attempt count, and last published generation, and cannot permit a stale worker to publish. The Regions directory exposes bounded sanitized failed, limited, and canceled entries. Preserve the public shared-work warning; any visitor can cancel an active job. See [ADR 0042](adr/0042-public-region-cancellation.md).

Enforce rolling attempt and wake quotas in production and return the reset time with a quota rejection. The trusted server build's `import.meta.env.DEV` bypasses those rolling quotas only; request input, source, byte, time, and three-attempt limits remain active. Client input cannot select the bypass. See [ADR 0043](adr/0043-region-quota-scope-and-reset.md).

Python and the region-request API share `src-worker/processing-version.json`. Persist its version in request parameters and frozen inventories, and enforce equality before recovery or processing. Version 5 introduces this guard; older or untagged work cannot resume or refresh under new rules. Load Region creates a current-version request while historical cached reads remain available. Drain older worker versions before admitting jobs for a different scientific version, including the version-5 transition. The queue does not route between mixed scientific versions. Bump the version when calibration, quality, reprojection, or snapshot algorithms change. See [ADR 0050](adr/0050-versioned-region-jobs.md).

Bound region processing to five fixed Container/Durable Object slots and one active job per container. Start capacity for outstanding work rather than prewarming all slots; leave excess work in Postgres and use `SKIP LOCKED` claims, leases, and fencing. An idle slot must not remain awake solely because another healthy worker has an active lease. Do not terminate supervision of healthy busy or claimable work at a fixed wall-clock deadline. Failed wake RPCs may use spare slot identities within the same five-slot bound; repeated startup and health failures retain their three-failure cutoff. See [ADR 0049](adr/0049-active-worker-supervision.md). Preserve existing quotas and per-request budgets. See [ADR 0046](adr/0046-bounded-worker-pool.md).

The viewer and region directory are public and require no account. `GET /api/sky/regions` returns paginated published `regions`, `next_cursor`, at most 100 shared active `processing` requests, and at most 100 recent failed, limited, or canceled entries in `failed`. Active entries use the same sanitized status fields as the individual request endpoint; never expose client quota digests, leases, raw inventories, private keys, or worker errors. A refresh may appear in both active and cached lists while its last good generation remains available. Directory reads never launch processing. See [ADR 0040](adr/0040-public-region-directory.md).

Retain scoped source-evidence and snapshot-metadata APIs when changing viewer presentation. The viewer has no separate snapshot-details drawer or viewport-coverage estimator. Requested footprint outlines do not certify measured pixel coverage; retain the cumulative latest-valid-pixel explanation and attribution links in About.

## Container Trust

Keep TLS verification enabled for upstream access. Python combines system trust with an optional Cloudflare runtime CA at startup. Only trusted development configuration may read the ignored `.tmp/gateway-local-ca.crt` public PEM and forward `ATLAS_DEV_CA_PEM` to the container; production configuration omits the binding and Docker excludes the file. Requests cannot supply a trust anchor. See [ADR 0045](adr/0045-development-container-ca.md).

## Resumable generation contract

The fixed-field processing and GitHub Actions continuation described by [ADRs 0031–0034](adr/0031-resumable-discovery.md) are historical. [ADR 0044](adr/0044-retire-preprocessing-paths.md) retires their entry points and APIs; [ADR 0053](adr/0053-retire-legacy-catalog.md) removes their unused catalog tables. Current on-demand retries retain their frozen inventory and cumulative limits; explicit refresh rediscovers sources. Never certify a failed or partial inventory as complete, expose private keys, or allow a stale lease to publish.

## Python (src-worker/)

- Type hints on all function signatures.
- `ruff` for linting and formatting, included in the `dev` dependency group in `pyproject.toml`.
- Use Python's standard `logging` for worker diagnostics.
- Every script that writes files must create its output directory; never assume it exists.
- Thresholds (flagged_pct limit, NaN limit, wavelength tolerance) are named constants at the top of the file, not inline magic numbers.

## TypeScript (src/)

- `bun lint`, `bun fmt`, and `bun check --no-script` provide the TypeScript checks.
- `bun check --no-script` must pass before merge.
- All manifest field names use snake_case to match Python output exactly.
- Validate API parameters, catalog rows, and external JSON with Effect Schema. Scope database clients to a query/request and cancel browser Effects when their view closes or changes.
- Library cards use versioned same-origin thumbnail URLs, with canonical IDs allowlisted from the bundled catalog. Only the server constructs the fixed NASA SkyView query. Use the shared `images` Cloudflare Cache API cache and 30-day immutable browser caching; never cache errors, HTML, differently sized JPEG placeholders, or bodies over 1 MiB. Preserve the 480×320 DSS2 red-band image without cropping. Rendering changes require a new URL version while retaining the `images` namespace. Append cards in batches as the Library scrolls and load images lazily; retain attribution and selection when previews fail. Previews are reference fields, not SPHEREx products. See [ADR 0071](adr/0071-library-thumbnail-cache.md).

## Sky Viewer and Atlas Naming

- Use **Sky Viewer** for the general celestial viewer. Use `Sky`/`sky` for its components, styles, DOM IDs, camera, labels, search, and known-object library. Viewer modules live in `src/lib/sky/`; `SkyViewer` is the root viewer component.
- Reserve **Atlas** and `Atlas`/`atlas` for SPHEREx imagery, snapshots, region requests, catalogs, processing, and storage. Those domain modules remain in `src/lib/atlas/`, with `AtlasRegions`, `AtlasRegionDirectory`, `AtlasAnalysisPanel`, and `AtlasTimeline` controls. The bundled star named Atlas keeps its astronomical name.
- Keep `/api/sky/` for current on-demand routes and retain historical table names, migrations, and ADR names. Standard HiPS names include `Allsky.png` and `moc_sky_fraction`.
- Temporary work and source cache files live under `.tmp/`. The fixed-field CLI, observation routes, and weekly-comparison routes are retired; obsolete historical database rows and object keys are cleanup targets, while committed on-demand generations must remain available.

## Catalog Contract

- Camera URLs accept `fov` values from 0.01° through 360° and `projection=AIT|SIN`, capped to the projection maximum. Preserve legacy `labels=objects`/`labels=other` mappings.
- Region/request and generation records govern snapshot visibility. The scoped map catalog requires a request, and metadata/tile routes expose only snapshots belonging to a committed on-demand generation. Historical preprocessed products are not served through the app.
- A catalog contains one generation's complete timeline: current by default, or a generation containing the explicitly requested snapshot, preferring current and then newest matching historical. Match the selected snapshot ID before any timestamp fallback. Never combine historical and current inventories into duplicate date dots. See [ADR 0051](adr/0051-generation-scoped-timelines.md).
- Store new on-demand assets under `regions/<region-id>/<version>/` in private `main`, following [ADR 0063](adr/0063-region-storage-prefixes.md). Keep readers for historical version-rooted snapshot and candidate assets and the migration utility until each environment's committed references and objects have been migrated and verified; local Postgres/S3Mock still needs them. Upload all required assets before committing publication; never expose private object keys or credentials to the browser. Copy and verify existing committed on-demand assets at unchanged keys before removing `atlas`; see [ADR 0052](adr/0052-private-main-bucket.md).
- Publish one HiPS layer per on-demand snapshot. The browser may load a second snapshot layer for date comparison; fixed-cell composition, dual-image HiPS export, and stored detection-frame replay are retired. Preserve historical ADRs and migrations. See [ADR 0069](adr/0069-retire-remaining-preprocessing-adapters.md).
- Keep cumulative latest-valid snapshots, per-pixel observation times, and transparent missing areas. Do not fabricate coverage or detections. Known-object labels are reference information, not SPHEREx detections.
- Python publication uses a direct Postgres session, advisory locks, idle heartbeats, and lease fencing. Failure or cancellation must not publish partial or stale work.

## Git

- Branch names: `feature/<thing>`, `fix/<thing>`, `chore/<thing>`.
- Commit messages: imperative present tense ("Add FLAGS analysis", not "Added" or "Adding").
- Downloads, generated products, and logs belong under the gitignored `.tmp/` directory.

## SPHEREx FLAGS interpretation

- Current on-demand processing masks quality-bad FLAGS bits: 0, 1, 2, 6, 7, 9, 10, 11, 14, 15, 17, 19, 20, 22, 24, 25, 26, 27, 28, and 29. Bits 12, 21, and 23 are not in the bad mask.
- The on-demand spectrum's mask (`BAD_BITS` in `src-worker/spectrum.py`) is that set plus bit 23 (`GHOST_FPA`, light from a bright source on another detector, which biases a measured flux) and minus bit 29, which the QR3 FLAGS header does not define. `tests/test_spectrum.py` pins this difference.
- Reject a source when more than 10% of its wavelength-selected pixels in the requested field are unusable. Invalid samples remain transparent.
- FLAGS definitions are in the [SPHEREx Explanatory Supplement](https://irsa.ipac.caltech.edu/data/SPHEREx/docs/overview_qr.html). Historical moving-object exceptions are retired with that processor; do not apply them to on-demand imagery.

## CI/CD

- `deploy.yml` deploys branch pushes and branch-only manual dispatch: `main` runs `just deploy` through Production; other branches run `just environment=preview deploy` through Preview using native Worker Previews under `tekong` and a reusable Neon database/storage branch. Cloudflare isolates Container applications and local DO namespaces automatically. Never add a production `script_name` to the Preview's `WORKER` binding. Production owns `tekong.dennise.me`; preview-only domain `tekong.dennise.dev` supplies `<branch-name>.tekong.dennise.dev`. Each normalized branch name identifies one Preview updated by successive commits. Reject stale runs and normalized-name collisions before provisioning; retain the existing Neon branch ID. See [ADR 0061](adr/0061-native-worker-previews.md) and [ADR 0062](adr/0062-stable-branch-preview-hostnames.md).
- The deploy recipe migrates before uploading and stops on migration failure. Production builds before migration and uploads prebuilt output; Preview deployment lets `cf previews deploy` build with native Preview intent after migration. A preview requires a valid `CF_PREVIEW_NAME`. Upload only the five allowlisted app settings: production uses a private temporary file; Preview configuration uses encrypted secret metadata. Provisioning credentials can remain in local `.env`. Never publish Preview Build Output containing upload values as an artifact. Neon cleanup remains manual. See [ADR 0060](adr/0060-allowlist-deployment-secrets.md), [ADR 0061](adr/0061-native-worker-previews.md), and [Preview Setup](development.md#branch-previews).
- No GitHub Actions image-generation workflow, fixed-field CLI, or automatic catch-up remains in this checkout. The hosted generation workflow was disabled on November 9, 2026, and its removal shipped with the November 10 release. See [ADR 0037](adr/0037-remove-actions-image-pipeline.md) and [ADR 0044](adr/0044-retire-preprocessing-paths.md).
- Use `just worker` or `just worker-once` to process queued on-demand requests. Preserve source/byte/time/attempt bounds, complete inventory, upload-before-publication, and lease fencing.
- Compose startup and teardown skip Docker when `CI=true`. Local `start`, `worker`, `worker-once`, `migrate`, and `test` start Postgres and S3Mock; installation, builds, and lint/type checks do not require Compose.

## Documentation and decisions

Update docs and specs with behavior, contract, configuration, and workflow changes during the task. Follow [the ADR guide](adr/README.md) for significant architecture decisions. Keep validation notes dated and distinguish local results from production rollout.

## Integrated Comparison and Exposure Contracts

- Cumulative daily snapshots, general individual-exposure sequences, and candidate-centered cutouts are distinct products. Describe time, coverage, spectral differences and optional/unavailable evidence explicitly. None confirms a discovery or provides calibrated photometry. The separate on-demand spectrum reports flux density with a 5% systematic allowance in its error bars; that allowance was measured, not derived. On five steady stars its 3.4 µm flux was 2 to 9% below WISE W1 (median 3% low), and no catalogue check was made at 0.75 to 1.1 µm. Do not describe it as calibrated photometry beyond that.
- Compare and candidate controls live in the current Sky Viewer; retain Sky names for general controls and Atlas names for SPHEREx processing. Shared links must preserve exact generation membership and never mix a refreshed snapshot with historical evidence.
- Candidate/exposure private keys are validated against the owning committed generation and region/version namespace. Never return storage keys in public metadata. Optional sprites consume the existing bounded worker allowance and never run during public GETs.
- On-demand spectrum contract: `GET /api/sky/spectrum?ra=&dec=&start=&end=` validates RA, Dec and 1 to 125 days, rounds the position to 0.0001°, and calls the `atlas-spectrum` container. The container reads IRSA SIA discovery (`irsa.ipac.caltech.edu`) and anonymous range reads from NASA's public `nasa-irsa-spherex` bucket at `s3.us-east-1.amazonaws.com`, and writes nothing. Accept only replies whose `engine` equals `SPECTRUM_ENGINE`; bump it with `ENGINE` in `src-worker/spectrum.py` and the route's `CACHE_VERSION` when the measurement changes. Spectrum JSON is scientific metadata, so it uses its own `spectrum.cache.invalid` key in the default edge cache and never the shared `images` cache. Its FLAGS mask intentionally differs from the imagery mask; see [the worker guide](../src-worker/README.md#on-demand-spectrum) and [ADR 0074](adr/0074-on-demand-spectrum-in-container-server.md).
- Catalog overlay contract: `GET /api/sky/overlay?catalog=gaia|wise&ra=&dec=&radius=` is a bounded server-side proxy to two fixed hosts, ESA's Gaia TAP service (`gea.esac.esa.int`) and IRSA Gator (`irsa.ipac.caltech.edu`). It validates the radius to 0.005–0.75°, returns at most 600 sources with a `truncated` flag, and caches answers for one day in the default edge cache under its own `overlay.cache.invalid` key, outside the shared `images` cache. Like the spectrum, it has no per-visitor budget. See [Catalog Overlays](specs.md#catalog-overlays-and-contamination-flags).
- Imported branch ADRs were renumbered 0064–0067 to preserve existing decision identities; general exposure playback is 0068. Preserve historical rationale and record new rollout separately.

- Generated and live-loaded application images must reuse `cachedImage` in the `images` namespace after source/access validation. Cache only HTTP 200 public image responses; never bypass generation/publication checks or cache scientific metadata, errors, or private responses. External sources are restricted to the fixed MAST reference prefix and existing HTTPS Wikimedia image hosts, without redirects. Sandbox proxied SVGs with restrictive CSP and nosniff. Keep freshness appropriate to each resource: one day for live photos/reference tiles, 30 days for versioned Library previews, and one year for immutable published products. See [ADR 0072](adr/0072-shared-image-cache.md).

- Tekong is served only through its configured production and native Preview custom domains. Keep `workersDev` and `previewUrls` false; do not rely on workers.dev URLs for fallback or smoke checks. See [ADR 0073](adr/0073-custom-domains-only.md).
