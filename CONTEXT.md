# Space Tekong

## Current Direction — November 11, 2026

Space Tekong is a public atlas for exploring known celestial objects and viewing SPHEREx observations without an account. Free Exploration shows the DSS2 Color reference sky, labels, search, and identification. SPHEREx Analysis adds on-demand region loading, shared job progress, cached imagery, and a request-scoped date timeline. Source and snapshot metadata remain available through their scoped APIs.

Analysis contains the request form. Regions lists active work and cached generations, with recent failed/limited/canceled requests in an expandable section. Layers, Analysis, and Regions open above the bottom-left toolbar through the same panel layout. Any visitor can cancel an active shared request; cancellation revokes its lease and preserves the previous generation and retry accounting. Limited requests expose Retry and Refresh in Analysis; work remains bounded to 1,000 sources, 8 GiB read, 2 GiB uploaded, and 30 minutes per attempt. Layers → Cached Regions highlights published requested footprints. Those footprints are not measured valid-pixel coverage. The timeline appears only when the selected request has published snapshots.

The user selected the private Neon S3-compatible `main` bucket for on-demand cache and accepts multi-minute background jobs. Python workers run in an on-demand Cloudflare Container pool capped at five concurrent region jobs, using IRSA SIA discovery and anonymous NASA S3 FITS sections. Further jobs wait in the durable Postgres queue. The workers retain calibration, quality masks, WCS reprojection, exact observation times, latest-valid composition, and immutable HiPS publication. Durable requests, inventory revisions, leases, and committed generations protect retries, cancellation, and the last good cache. Each processing database session remains alive while its advisory lock is held. See [ADR 0046](docs/adr/0046-bounded-worker-pool.md) and [ADR 0052](docs/adr/0052-private-main-bucket.md).

The Worker is the only processing entry point. `just worker` drains queued requests and `just worker-once` handles one. Fixed-field commands, TOML configuration, moving-object and weekly comparison code, old observation/comparison APIs, and the preprocessed viewer are retired under [ADR 0044](docs/adr/0044-retire-preprocessing-paths.md). Production migration removed seven preprocessing-only tables; historical migrations and decision records remain. Obsolete production preprocessing rows and bucket objects were removed during cutover. See [ADR 0053](docs/adr/0053-retire-legacy-catalog.md).

Production enforces rolling attempt and wake quotas and returns reset metadata with HTTP 429. Development bypasses those quotas through the trusted Vite development flag. Request geometry, source/input/output/time budgets, and the retry cap still apply. See [ADR 0043](docs/adr/0043-region-quota-scope-and-reset.md).

The GitHub Actions image-generation workflow was disabled on November 9, 2026 and removed. The on-demand release was deployed on November 10; its first production request reached Ready on November 11 in Asia/Singapore, processing 16 observations into one published snapshot with 24.56% valid-pixel coverage. The temporary migration-check branch was removed. Five-way concurrency, browser rendering, broader scientific coverage, and operating costs remain unverified. See the [deployment record](docs/deployment.md), [specifications](docs/specs.md), and [Worker operations](src-worker/README.md#on-demand-worker).

As of November 12, 2026, SPHEREx Analysis also searches each new region for moving-source candidates and draws their detections and fitted trajectories on the map, with a pop-up of scores, validation rules, and known-object results. This is implemented and tested locally and is not deployed. See [ADR 0054](docs/adr/0054-request-scoped-candidate-detection.md), [ADR 0055](docs/adr/0055-generation-scoped-candidate-catalog.md), [ADR 0056](docs/adr/0056-time-boxed-known-object-lookup.md), and [ADR 0057](docs/adr/0057-isolated-candidate-work.md).

New jobs and inventories persist scientific processing version 6, which adds optional full-band candidate analysis; version 5 is the deployed version. Recovery rejects older or untagged work; Load Region creates a compatible request while historical cached generations remain readable. Historical snapshot links use their own generation's timeline, and stalled active jobs expose a guarded Retry after two minutes without updates. See [ADR 0050](docs/adr/0050-versioned-region-jobs.md) and [ADR 0051](docs/adr/0051-generation-scoped-timelines.md).

## Language

- **Requested Region**: A bounded celestial footprint with a stable geometry identity.
- **Region Request**: Geometry plus absolute dates, collection, wavelength, pixel scale, and processing rules.
- **Observation**: One SPHEREx exposure with its exact observation time, source ID, detector, and processing revision. A reprocessed exposure is not a new observation time.
- **Snapshot**: An immutable cumulative image using each pixel's newest valid source through a daily cutoff. Earlier valid pixels remain underneath later holes, and exact source times remain evidence.
- **Cached Generation**: A completed inventory and its committed snapshots. Older committed on-demand generations remain addressable after refresh.
- **Catalog**: Public request and snapshot metadata derived from Postgres. App-owned URLs proxy authorized assets from private storage; credentials and private keys remain server-side.
- **Cutout**: A bounded FITS section read anonymously from NASA S3 and cropped locally, preserving native calibration and WCS.
- **Known Celestial Object**: Reference information from bundled labels or CDS/SIMBAD lookups, not a SPHEREx detection.
- **Candidate**: A possible moving source found by automated detection in a requested region's exposures. It needs investigation and is never a confirmed discovery.
- **Detection Run**: One search of a committed generation's exposures, reported as complete, incomplete, skipped, or failed with a reason.
- **Detection Frame**: One exposure's full-band image on the request grid, used only for finding sources. Snapshots use the narrow-band fragments instead.

## Implementation Names and History

Branch deployment support deployed to Production and native `feature/region-explorer` Preview on November 13, 2026. See the [rollout record](docs/deployment.md#native-preview-rollout-november-13-2026). `main` retains Production; other repository branches use native Worker Previews under `tekong`, with automatically isolated Container apps and local DO namespaces plus reusable Neon database/storage branches. See [ADR 0061](docs/adr/0061-native-worker-previews.md) and [setup](docs/development.md#branch-previews). The GitHub Preview credentials and Neon variables are configured. The updated preview-only parent domain `tekong.dennise.dev` supplies `<branch-name>.tekong.dennise.dev`, with one stable Preview per normalized branch name. This URL change is local and requires the parent-domain configuration to be redeployed; the recorded successful rollout used the previous URL layout. See [ADR 0062](docs/adr/0062-stable-branch-preview-hostnames.md). Provisioning settings in local `.env` remain excluded from app deployment under [ADR 0060](docs/adr/0060-allowlist-deployment-secrets.md). Neon branches require manual cleanup even after deleting a Cloudflare Preview.

The feature is Atlas Viewer. Components and modules use Atlas terminology; frontend modules live in `src/lib/atlas/`. Python worker and container code live in `src-worker/`; each pool slot uses a Worker Durable Object. Current APIs retain `/api/sky/` paths and standard HiPS names. Downloads and temporary artifacts belong under `.tmp/`.

On-demand state uses `atlas_regions`, `atlas_region_requests`, and `atlas_region_generations`; imagery uses `atlas_sources` and `atlas_snapshots`; candidates use `atlas_candidate_runs` and `atlas_candidates`, which exist only locally until the next deployment. Production migration removed seven unused preprocessing tables without dropping these five active tables. The app reads and writes version-rooted assets in private `main`; the former production `atlas` bucket has been removed. Existing committed on-demand assets must be copied to matching keys before removing any other prior bucket.

Past resets and storage moves are historical rollout records, not proof of current production state. See [development history](docs/development.md) and the [decision log](docs/adr/README.md).
