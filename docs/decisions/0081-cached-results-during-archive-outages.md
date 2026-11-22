# 0081. Recover Cached Results During Archive Outages

- Status: Accepted
- Date: 2026-11-15
- Supersedes: None. Extends the historical-cache recovery in [0078](0078-available-observation-dates.md).
- Amended: [0082](0082-s3-observation-index.md) supplies availability from the application-owned metadata index. The fixed-date submission gate and exact-cache recovery remain.

## Context

IRSA observation queries can fail while previously published imagery remains available. Required live date choices correctly prevent unsupported new requests, but the Analysis form previously offered no direct path from an unavailable field to its existing results. A historical cache cannot establish complete current archive coverage.

## Decision

Add a separate cache-only mode to the existing estimate endpoint. Match the normalized write-path geometry and exact wavelength, return at most 20 current published generations with owned snapshots, and signal additional results. Reuse the public cached-region contract and do not consult IRSA or start a processing job.

After a live availability failure, retain that error and offer explicit historical cached-result buttons. Changing geometry or wavelength invalidates stale cache responses immediately. Empty or failed cache searches remain distinct from live archive absence. New browser analyses still require successful availability and valid observed dates.

### Alternatives Considered

Presenting cached dates as live availability would imply completeness that the cache cannot establish. Returning visitors only to the full directory works but hides matching results. Scanning the public FITS bucket is not a bounded spatial lookup: its keys are organized by processing and detector, without an independently verified sky index.

## Consequences

Historical imagery remains accessible through the failed form without new quota use or an archive dependency. Exact geometry matching intentionally excludes nearby fields. This recovery cannot restore fresh processing while IRSA discovery is unavailable. No database migration, storage rewrite, or scientific identity change is required by this endpoint.

### Status Notes

Implemented locally on November 15, 2026; not deployed.

### References

- [Region Guidance Specification](../references/specifications.md#region-request-guidance).
- [Cache Lookup](../../src/lib/atlas/regions.server.ts).
- [Analysis Form](../../src/components/atlas-region-form.tsx).
