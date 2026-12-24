# 0024. Anchor-relative moving-object registration

- Status: Accepted
- Date: 2026-10-24
- Amendment: Relevant generation defaults are superseded by [the November 3 decision](0032-committed-registration.md); original rationale remains below.
- Supersedes: The registration-reference contract in [0022](0022-moving-object-regions.md).

## Context

Moving-object frames register against cumulative partial coverage. Previously, each frame extended that coverage without compensating its measured shift. The recorded shifts therefore referred to different composites, while the observation API subtracted them as if they shared one reference. A synthetic chain with 0.8 pixels of drift recorded only 0.4 pixels against its last composite.

## Decision

Translate reference contributions into the first accepted frame's coordinates before extending registration coverage. Record every measured shift relative to that anchor. Apply the same reconstruction to published frames on reruns. Keep source, aligned FITS, previews, and predictions on their existing output WCS grid; only the internal registration reference is translated.

Version moving-object fingerprints separately and mark corrected evidence `anchor-coverage`. Comparisons using the earlier `accepted-coverage` evidence return a reprocessing error because those local shifts cannot establish a pair's residual. Preserve historical rows and assets.

### Alternatives Considered

- Measuring each pair on demand would require scientific FITS processing in the Worker or a new ingestion product for every pair.
- Registering only against the anchor would lose frames that require partial-coverage bridges.

## Consequences

Reference reconstruction adds reprojection work but retains existing validity-aware interpolation. Newly processed frames share a registration reference understood by the current comparison API. Existing moving-object frames need reprocessing before comparison; ordinary observation identities remain unchanged.

### Status Notes

Implemented locally; production reprocessing is unverified.

### References

- [Specification](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#moving-object-regions).
- Historical registration implementation, comparison API, and moving-object tests were retired by [0044](0044-retire-preprocessing-paths.md).
