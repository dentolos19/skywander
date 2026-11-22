# 0078. Require Available Observation Choices In The Analysis Form

- Status: Accepted
- Date: 2026-11-14
- Supersedes: The manual-date-entry fallback in [0077](0077-coverage-aware-region-selection.md). Its bounded metadata lookup remains in effect.
- Amended: [0081](0081-cached-results-during-archive-outages.md) adds an explicit cache-only recovery path while preserving the live-availability submission gate.
- Amended: [0082](0082-s3-observation-index.md) supplies availability from the application-owned metadata index. The fixed-date submission gate and exact-cache recovery remain.
- UI Grouping Superseded: [0092](0092-region-analysis-controls.md) separates Regions, Analysis, and general Tools. The fixed-date and request-lifecycle decisions below remain in effect.

## Context

Free-form dates make it easy to request an empty period and consume a public processing attempt. The requested Analysis workflow offers fixed observation choices and combines setup with shared region results. Archive metadata can supply these choices without reading FITS or starting a worker, but cannot guarantee usable pixels.

## Decision

Require successful availability lookup for new browser submissions. Offer From/Through endpoints drawn only from observed UTC dates for the selected supported wavelength, within the existing 31-day interval limit. Keep Run Analysis disabled until a matching choice exists. Lookup failures offer explicit retry or a smaller region. Existing retries, refreshes, and the validated absolute-interval API remain independent of this browser gate.

Reuse the existing request lifecycle, directory, selected-generation results, and worker progress in one Analysis panel. Regions opens request details while keeping published imagery available during processing. Keep observation progress distinct from candidate search and publication.

### Alternatives Considered

- Retaining manual loading during metadata outages preserves access but conflicts with the requested fixed-date workflow and can create avoidable empty attempts.
- Selecting exactly one day is simpler, but prevents choosing multi-date timelines within the existing bounded request interval.
- An arbitrary set of nonconsecutive dates would require changing request identities and inventory contracts. Available interval endpoints fit the current API and cache identities.

## Consequences

New browser analyses depend on the bounded metadata lookup being available. Dense fields may require a smaller region, and metadata matches still do not certify usable image coverage. Historical cache reads and recovery remain usable during availability outages. No database migration, scientific processing-version change, storage rewrite, or new dependency is required.

### Status Notes

Implemented locally on November 14, 2026; not deployed.

### References

- [Analysis Guidance And Acceptance Checks](../references/specifications.md#region-request-guidance).
- [Viewer Usage](../guides/development.md).
