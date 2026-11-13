# Space Tekong

## Current Direction — November 9, 2026

Space Tekong is a public atlas for exploring known celestial objects and viewing SPHEREx observations without an account. Free Exploration shows the DSS2 Color reference sky, labels, search, and identification. SPHEREx Analysis adds on-demand region loading, shared job progress, cached imagery, and a request-scoped date timeline. Source and snapshot metadata remain available through their scoped APIs.

Analysis contains the request form. Regions lists active work and cached generations, with recent failed/limited/canceled requests in an expandable section. Layers, Analysis, and Regions open above the bottom-left toolbar through the same panel layout. Any visitor can cancel an active shared request; cancellation revokes its lease and preserves the previous generation and retry accounting. Limited requests expose Retry and Refresh in Analysis; work remains bounded to 1,000 sources, 8 GiB read, 2 GiB uploaded, and 30 minutes per attempt. Layers → Cached Regions highlights published requested footprints. Those footprints are not measured valid-pixel coverage. The timeline appears only when the selected request has published snapshots. View compares two dates of the selected request (two-colour, blink, or fade) and adjusts contrast, stretch, background noise, and invert in the browser.

The existing private Neon S3-compatible `atlas` bucket and multi-minute background jobs were confirmed by the user. Python workers run in an on-demand Cloudflare Container pool capped at five concurrent region jobs, using IRSA SIA discovery and anonymous NASA S3 FITS sections. Further jobs wait in the durable Postgres queue. The workers retain calibration, quality masks, WCS reprojection, exact observation times, latest-valid composition, and immutable HiPS publication. Durable requests, inventory revisions, leases, and committed generations protect retries, cancellation, and the last good cache. Each processing database session remains alive while its advisory lock is held. See [ADR 0046](docs/adr/0046-bounded-worker-pool.md).

The Worker is the only processing entry point. `just worker` drains queued requests and `just worker-once` handles one. Fixed-field commands, TOML configuration, moving-object and weekly comparison code, old observation/comparison APIs, and the preprocessed viewer are retired under [ADR 0044](docs/adr/0044-retire-preprocessing-paths.md). Historical database rows, storage objects, migrations, table declarations, and decision records remain; no data reset is part of this cleanup.

Production enforces rolling attempt and wake quotas and returns reset metadata with HTTP 429. Development bypasses those quotas through the trusted Vite development flag. Request geometry, source/input/output/time budgets, and the retry cap still apply. See [ADR 0043](docs/adr/0043-region-quota-scope-and-reset.md).

The GitHub Actions image-generation workflow is removed locally; its hosted workflow was disabled on November 9, 2026. Application deployment remains separate. The on-demand changes are local and have not been pushed or deployed. See the [implementation plan](docs/on-demand-spherex-plan.md), [specifications](docs/specs.md), [development guide](docs/development.md), and [Worker operations](src-worker/README.md#on-demand-worker).

## Language

- **Requested Region**: A bounded celestial footprint with a stable geometry identity.
- **Region Request**: Geometry plus absolute dates, collection, wavelength, pixel scale, and processing rules.
- **Observation**: One SPHEREx exposure with its exact observation time, source ID, detector, and processing revision. A reprocessed exposure is not a new observation time.
- **Snapshot**: An immutable cumulative image using each pixel's newest valid source through a daily cutoff. Earlier valid pixels remain underneath later holes, and exact source times remain evidence.
- **Date Comparison**: Showing two snapshots of one request together in the browser to spot moving or changing objects. It changes only how pixels are drawn, never the stored imagery.
- **Cached Generation**: A completed inventory and its committed snapshots. Older committed on-demand generations remain addressable after refresh.
- **Catalog**: Public request and snapshot metadata derived from Postgres. App-owned URLs proxy authorized assets from private storage; credentials and private keys remain server-side.
- **Cutout**: A bounded FITS section read anonymously from NASA S3 and cropped locally, preserving native calibration and WCS.
- **Known Celestial Object**: Reference information from bundled labels or CDS/SIMBAD lookups, not a SPHEREx detection.
- **Candidate**: A possible change requiring investigation. Automatic detection and ranking remain outside current scope; the app does not invent detections.

## Implementation Names and History

Branch deployment support is implemented locally as of November 13, 2026, with hosted rollout pending. `main` retains Production; other repository branches use native Worker Previews under `tekong`, with automatically isolated Container apps and local DO namespaces plus reusable Neon database/storage branches. See [ADR 0061](docs/adr/0061-native-worker-previews.md) and [setup](docs/development.md#branch-previews). The GitHub Preview credentials and Neon variables are configured. Preview-only parent domain `dennise.dev` supplies `tekong-preview-<id>.dennise.dev` after its one-time trigger configuration is applied. Provisioning settings in local `.env` remain excluded from app deployment under [ADR 0060](docs/adr/0060-allowlist-deployment-secrets.md). Neon branches require manual cleanup even after deleting a Cloudflare Preview.

The feature is Atlas Viewer. Components and modules use Atlas terminology; frontend modules live in `src/lib/atlas/`. Python worker and container code live in `src-worker/`; each pool slot uses a Worker Durable Object. Current APIs retain `/api/sky/` paths and standard HiPS names. Downloads and temporary artifacts belong under `.tmp/`.

On-demand state uses `atlas_regions`, `atlas_region_requests`, and `atlas_region_generations`; imagery uses `atlas_sources` and `atlas_snapshots`. Legacy table declarations and migrations are preserved so schema generation cannot propose accidental destructive drops. The historical `main` bucket and its products are no longer active app paths.

Past resets and storage moves are historical rollout records, not proof of current production state. See [development history](docs/development.md) and the [decision log](docs/adr/README.md).
