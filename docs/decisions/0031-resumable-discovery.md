# 0031. Persist complete discovery windows and refresh horizons

- Status: Accepted
- Date: 2026-11-03
- Supersedes: Uncached discovery in [0018](0018-event-driven-ingestion.md).

## Context

The November 3 run spent about twelve minutes discovering historical months before IRSA timed out. Completed query windows were discarded, although FITS pixels already came from S3.

## Decision

Store successful, non-overflow SIA window responses in Drizzle-managed `atlas_discovery_windows`, keyed by exact spatial, collection, band, and time constraints. Reuse them for at most 24 hours, then reconcile history again on an invoked refresh. Preserve recursive overflow splitting and require all windows before publication. Freeze a cell/band refresh's end time in `atlas_refreshes` until its source backlog and publication finish. Pending work is derived from persisted inventory responses minus committed assessment IDs. Never persist a partial or failed response as complete.

### Alternatives Considered

A runner-only journal would disappear on cache eviction. Permanent historical caching could miss late releases. Replacing discovery with S3 listings would not supply the existing spatial/spectral query contract.

## Consequences

Apply the additive migrations before processing. A late historical release can take up to 24 hours plus the next invocation to be rediscovered. There is no new schedule. Existing product revisions remain immutable. Current partial-month windows can still be queried again when a new refresh changes its horizon.

### Status Notes

Implemented locally; rollout pending.

### References

- [Discovery](../../src/backend/discover.py), [refresh ownership](../../src/backend/atlas_run.py), and [specification](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#resumable-atlas-processing).
