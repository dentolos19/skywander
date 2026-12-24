# 0034. Compose bounded atlas cells with shared immutable tiles

- Status: Accepted
- Date: 2026-11-03
- Retirement amendment, 2026-11-13: Aggregate snapshot routing and multi-layer viewer adapters are superseded by [0069](0069-retire-remaining-preprocessing-adapters.md). The original decision and rationale below remain historical.
- Amendment: [0035](0035-on-demand-spherex-regions.md) replaces configured default expansion with requested region caching while retaining bounded grids and immutable assets. Production rollout is separate.
- Operational amendment, 2026-11-09: Each on-demand reader uses 1 MiB source blocks, retaining up to four blocks for each of four ETag-keyed sources, for at most 16 MiB of cached blocks per container. The 128 MiB figure in Consequences records the earlier fixed-cell implementation.
- Supersedes: Single-grid default publication and duplicated PNG storage in [0020](0020-latest-valid-atlas-snapshots.md).

## Context

Enlarging one TAN grid increases each source's reprojection work. Adding a band previously changed the full atlas fingerprint. Daily snapshots duplicate unchanged PNG tiles and cumulative provenance is fetched for every image request.

## Decision

Configure adjacent bounded cells in `atlas.cells`, inherit the existing per-cell size and pixel scale, and process each cell/band with an independent version. Share the 100-distinct-upstream-revision budget across cells/bands. Publish immutable aggregate manifests referencing committed cell snapshots, with sampled union coverage and a union tile index. The viewer loads all referenced HiPS layers together. Seed east and west cells adjacent to the northern grid.

Store PNGs at `<cell-version>/tiles/<sha256>.png`; each published snapshot maps its authorized resource paths to those objects. Reuse existing objects after checking their size. Retain original private routes and legacy per-snapshot assets. Image authorization loads prefix/assets only; evidence retains full provenance. Preload existing snapshot identities once per cell run.

### Alternatives Considered

One larger array retains area-dependent processing and exceeds existing bounds. Rewriting all legacy URLs or replacing HiPS is unnecessary. Per-cell layers reuse the spherical viewer and avoid materializing a large combined science array.

## Consequences

Cell footprints can overlap, and their layers use deterministic precedence. Observation times remain in each cell's calibrated FITS; an aggregate is not a new single exposure. Exact newest-pixel arbitration across overlapping cells is not introduced. Cells retain separate spatial cutouts and share a bounded 128 MiB LRU of ETag-keyed upstream byte blocks during a run. Only hot overlapping reads are coalesced; eviction remains safe. Aggregate metadata reuses common brightness limits and summarizes all contributing ranges. Previously published observations, snapshots and comparisons remain addressable. Coverage and costs require separate production rollout. These explicit limits avoid pretending this is an unlimited all-sky scientific mosaic.

### Status Notes

Implemented locally; production publication pending.

### References

- Cell orchestration was retired by [0044](0044-retire-preprocessing-paths.md). Shared [snapshots](../../src/backend/snapshots.py) and the [viewer](../../src/components/sky-viewer.tsx) remain; see the [historical specification](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#resumable-atlas-processing).
