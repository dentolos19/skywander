# 0035. Request SPHEREx Regions From the Atlas Viewer

- Status: Accepted
- Date: 2026-11-09
- Cleanup amendment: [0044](0044-retire-preprocessing-paths.md) retires the manual fixed-field commands and legacy product API compatibility paths previously retained here. Historical stored data remains preserved.
- Viewer amendment: [0039](0039-on-demand-only-viewer.md) replaces the fixed Analysis panel and global legacy-imagery fallback with the on-demand Analysis form and cached regions in Layers.
- Identity amendment: [0050](0050-versioned-region-jobs.md) enforces saved scientific versions across processing and recovery. Catalog amendment: [0051](0051-generation-scoped-timelines.md) pins historical shared timelines to one committed generation.
- Storage amendment: [0052](0052-private-main-bucket.md) changes the selected private cache bucket to `main`; [0053](0053-retire-legacy-catalog.md) retires unused preprocessing tables.
- Discovery amendment: [0076](0076-dr1-and-qr3-image-discovery.md) expands the archive scope to DR1 and QR3 wide/deep spectral images.
- Supersedes: Fixed-field viewer defaults and prohibition on optional cached-region outlines in [0020](0020-latest-valid-atlas-snapshots.md) and [0034](0034-bounded-atlas-cells.md). [0037](0037-remove-actions-image-pipeline.md) separately removes the execution policy from [0033](0033-independent-generation-workloads.md). Scientific processing and immutable publication contracts remain useful.

## Context

The user wants to select a sky region, load SPHEREx observations and metadata on demand, cache the processed result, and show cached regions. Current fixed atlas/moving workloads start on relevant pushes, and the catalog chooses one snapshot per wavelength/day across regions. Direct unsigned S3 section reads and calibrated processing already exist. S3 paths do not provide a spatial observation index.

## Decision

Use region-scoped requests: discover intersecting observations with bounded IRSA SIA2 queries, read FITS sections anonymously from NASA S3, process with the existing Python calibration/WCS code, and publish immutable region products. Reuse the existing private Neon S3-compatible `atlas` bucket, as the user confirmed. Keep observation evidence separate from cumulative snapshot times.

Give each region and scientific request a stable identity. Add a selection control and an optional cached-region footprint/list control. Scope imagery, timelines, and shared URLs to a selected region/request. Preserve exact historical asset URLs and the last good generation during refresh or failure. [0037](0037-remove-actions-image-pipeline.md) removes automatic GitHub image processing, including moving workloads; retain explicit maintenance and existing data. Execute new requests in [Cloudflare Containers](0038-cloudflare-region-worker.md).

### Alternatives Considered

Continuing fixed-field preprocessing conflicts with the requested product direction. Scanning S3 keys by sky position cannot supply authoritative footprint discovery. Building an archive-wide metadata mirror adds an ingestion and revision system without a documented ready-made SPHEREx footprint Parquet product. Migrating cache providers is unnecessary because the user selected the current bucket.

## Consequences

Uncached regions wait for processing; cached regions load reusable results. New request/schema/catalog contracts are needed. SIA availability, sparse narrow-band coverage, calibration, and public processing costs remain constraints. Requested footprints must not be described as valid-data coverage. This proposal does not authorize a data reset or claim production rollout.

### Status Notes

On 2026-11-09. Implemented locally; production rollout pending.

### References

- [Implementation Plan](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/on-demand-spherex-plan.md).
- [Product and Acceptance Scope](../references/specifications.md#on-demand-spherex-regions).
- [Cloudflare Python Job Execution](0038-cloudflare-region-worker.md).
- [IRSA Cloud Access](https://irsa.ipac.caltech.edu/cloud_access/), [IRSA SIA2](https://irsa.ipac.caltech.edu/ibe/sia.html).
