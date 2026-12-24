# 0002. Fetch source FITS on demand from IRSA

- Status: Superseded by 0007
- Date: 2026-10-11

## Context

The original prototype processed a fixed observation pair. Raw FITS files were needed by the pipeline, while visitors consumed prepared previews. The original record estimated about 71 MB per full source file and treated storage cost as a constraint.

## Decision

Fetch raw sources from IRSA when processing and discard them afterward instead of retaining them in R2. For that fixed-pair prototype, storing files the viewer never read would add storage cost without a direct visitor benefit.

### Alternatives Considered

Caching raw FITS in R2 would reduce dependence on repeated upstream downloads. The original decision favored lower retained storage for the small prototype workload.

## Consequences

IRSA downtime or rate limiting could block a run, so publication needed to preserve the last usable catalog. Repeated and expanding ingestion changed the tradeoff: ADR 0007 introduced anonymous public S3 reads, retained evidence, and verified cutout caching. This record explains the earlier choice, not current source retention.

### Status Notes

Superseded by [ADR 0007](0007-automated-sky-catalog.md) on 2026-10-08. Date note: Original decision date not recorded; documentation revised 2026-10-11.

### References

- [Historical source and publication behavior](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#historical-source-and-publication-behavior).
- [Current source and cache contracts](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#observation-catalog-and-source-contracts).
