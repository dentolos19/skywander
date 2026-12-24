# 0104. Raise Shared Processing Quotas And Expose Usage

- Status: Accepted
- Date: 2026-11-16
- Amendment: [ADR 0123](0123-next-steps-and-overlay-limit.md) shows quotas in Menu only in SPHEREx Analysis.
- Supersedes: The numeric production quotas retained in [0043](0043-region-quota-scope-and-reset.md). Its trusted development bypass and rolling reset behavior remain.

## Context

Ten shared admissions per day prevent additional visitors from using processing even while worker capacity is available. The user requested higher quotas and visible usage while preserving worker concurrency and every per-job safety limit.

## Decision

Use one shared quota definition for admission, reset calculations, and menu display: 100 processing admissions per rolling 24 hours globally and 10 per connection/IP per hour. Raise the separate recovery-wake limits to 200 globally per rolling 24 hours and 20 per connection/IP per hour. Region and scientific-product admissions continue sharing the same ledger and transactional lock; retries and refreshes retain their existing accounting. Preserve the UTC-day connection-digest rotation and trusted development bypass.

Provide a read-only, uncached quota summary for the current connection without exposing IPs, client digests, raw histories, or private job state. Show usage, limits, and blocking reset times in Menu, with refresh available. The [specification](../references/specifications.md#processing-quotas-and-exact-cache-reuse) defines the API and UI contracts.

### Alternatives Considered

Removing daily quotas would remove the aggregate public-work budget. Raising worker concurrency would not address the daily admission bottleneck and conflicts with the requested unchanged concurrency limits. Static menu values alone would hide whether shared quota is already exhausted.

## Consequences

More visitors can admit work while processing remains bounded by eight region/product workers within ten containers and unchanged source, transfer, duration, and attempt limits. Aggregate daily compute and transfer costs can rise. The menu is an advisory snapshot, not a reservation; another visitor can consume available quota before submission. No history reset or migration is needed.

### Status Notes

Implemented locally on November 16, 2026; deployment pending.

### References

- [Quota Model](../../src/lib/atlas/quotas.ts).
- [Admission Implementation](../../src/lib/atlas/regions.server.ts).
- [Quota Tests](../../tests/region-quota.test.ts).
