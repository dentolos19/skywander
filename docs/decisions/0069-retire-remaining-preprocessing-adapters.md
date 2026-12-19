# 0069. Retire Remaining Preprocessing Adapters

- Status: Accepted
- Date: 2026-11-13
- Partially Superseded: Historical-data adapters by [0095](0095-retire-historical-data-adapters.md), November 15, 2026. The original decision below is retained as history.
- Supersedes: Aggregate snapshot rendering in [0034](0034-bounded-atlas-cells.md). Completes the source-code retirement in [0044](0044-retire-preprocessing-paths.md).

## Context

The on-demand worker publishes one HiPS image per snapshot, but the app retained aggregate cell-snapshot decoding and multi-layer rendering from the fixed preprocessing pipeline. The Python HiPS exporter also retained an unused second-image argument. Read-only inventories found no aggregate cell references or second-image assets in the six local snapshots or the one production snapshot. Preview databases were not inspected.

## Decision

Expose one generation-owned `layer` per snapshot and remove aggregate `cell_snapshots`/`layers` routing, multi-layer loading, and second-image HiPS export. Date comparison continues to load two independently authorized snapshots. Remove unused preprocessing helpers and presentation files; keep scientific evaluation helpers with their tests.

Preserve schema migrations, ADR history, processing-version guards, historical request decoding, old label URLs, and version-root asset readers. Existing local snapshots and candidate cutouts still require those readers and the storage migration utility. No data migration, deletion, or processing-version change is part of this cleanup. See the [specification](../references/specifications.md#latest-valid-atlas-snapshots).

### Alternatives Considered

Retaining the unused aggregate adapter leaves a second image-routing path with no current writer or observed data. Removing all historical compatibility would break existing local imagery and could break independent Preview data. The cleanup removes inactive adapters while retaining the compatibility that still serves data.

## Consequences

Current snapshot URLs, private asset authorization, image alignment, coverage, comparison controls, and exposure playback remain unchanged. Fixed preprocessing aggregate metadata is no longer interpreted as a list of images. Preview upgrades must use committed on-demand snapshots; their data was not inventoried here. This records a local cleanup, not a deployment or a claim that IRSA processing has recovered.

### Status Notes

Implemented locally on November 13, 2026; not deployed.

### References

- [Snapshot API And Resource Checks](../../tests/map.test.ts).
- [HiPS Publication](../../src/backend/hips.py).
- [Production Rollout](../guides/deployment.md).
