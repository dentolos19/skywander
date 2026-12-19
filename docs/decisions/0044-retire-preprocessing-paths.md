# 0044. Retire the Fixed Preprocessing Paths

- Status: Superseded in part by 0053
- Date: 2026-11-09
- Cleanup amendment, 2026-11-13: [0069](0069-retire-remaining-preprocessing-adapters.md) retires the remaining aggregate-viewer and second-image adapters locally. The earlier production cutover is recorded in the [deployment history](../guides/deployment.md).
- Supersedes: Retained manual fixed-field generation and legacy observation/comparison APIs in [0007](0007-automated-sky-catalog.md), [0035](0035-on-demand-spherex-regions.md), [0037](0037-remove-actions-image-pipeline.md), and [0041](0041-retire-preprocessed-viewer.md). Shared scientific processing and immutable on-demand generations remain.

## Context

The on-demand viewer and Worker replaced the fixed-field product, but the repository still contained its manual CLI, TOML configuration, moving-object processing, weekly comparisons, and direct legacy APIs. The user requested removing the old and unnecessary files after migrating images and analysis to on-demand requests.

## Decision

Make the Worker and region-request APIs the only SPHEREx processing and viewing path. Remove the manual fixed-field CLI and configuration, exclusive moving-object and weekly-comparison code, obsolete preview rendering, and the old observation/comparison routes and server modules. Reduce the map catalog to request-scoped snapshots.

Retain the calibration, quality masks, FITS source reads, cache, WCS reprojection, latest-valid snapshots, HiPS publication, and private asset reader used by on-demand processing. Keep regression coverage for those shared scientific and storage contracts. Preserve historical migrations, table declarations, database rows, object storage, and ADRs; this cleanup does not reset data or change scientific processing identities.

### Alternatives Considered

Keeping unused compatibility routes and operator commands leaves two product paths and their dependencies to maintain. Deleting every former pipeline module would also remove scientific functions the on-demand Worker still needs. A database or bucket reset is unnecessary for removing unused source code.

## Consequences

The old groups, observations, manifest, individual-frame, weekly-map, and comparison-HiPS endpoints are retired. Their historical URLs no longer serve products through the app. Current on-demand request, generation, snapshot, metadata, and tile URLs remain supported. Operators use `just worker` for durable queued requests. Stored historical data remains available for a deliberate future migration, without an active compatibility API.

### Status Notes

Accepted for retired paths. Retention of obsolete fixed-field tables is superseded by [0053](0053-retire-legacy-catalog.md); production rollout remains pending.

### References

- [Region Specifications](../references/specifications.md#on-demand-spherex-regions).
- [Worker Operations](../../src/backend/README.md#on-demand-worker).
- [Development Guide](../guides/development.md).
