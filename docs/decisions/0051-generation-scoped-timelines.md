# 0051. Keep Shared Timelines Within One Generation

- Status: Accepted
- Date: 2026-11-10
- Supersedes: The mixed current-and-historical snapshot catalog behavior under [0035](0035-on-demand-spherex-regions.md). Historical snapshot URLs and immutable assets remain supported.

## Context

The catalog added a requested historical snapshot to the current generation. After refresh changed source revisions, this could return two different snapshots for the same observation date. The viewer rendered duplicate dates and could highlight a timestamp match instead of the explicitly selected snapshot ID.

## Decision

Return one committed generation's complete timeline. Without a snapshot parameter, select the request's current published generation. With an explicit snapshot, select a generation containing that snapshot, preferring the current generation and otherwise the newest matching historical generation. Exact snapshot IDs take precedence over timestamp fallback in the viewer.

### Alternatives Considered

Deduplicating a mixed catalog by date would still combine scientific inventories and could discard the explicitly requested historical revision. Returning only the requested snapshot would remove the rest of that generation's timeline. Pinning the complete generation preserves both historical selection and dated navigation.

## Consequences

Historical links retain their selected image and the corresponding observation dates after refresh. Current directory entries still open current imagery. Existing membership checks and asset URLs remain unchanged; no data or schema migration is required.

### Status Notes

Deployed on November 10, 2026; see the [cutover record](../guides/deployment.md). Historical-link behavior remains subject to live data.

### References

- [Viewer Specification](../references/specifications.md#sky-viewer).
- [Shared URL Contracts](../references/specifications.md#shared-urls-and-interfaces).
- [Catalog Implementation](../../src/lib/atlas/map.server.ts).
