# 0067. Run-scoped candidate catalog and read API

- Status: Superseded by 0055
- Date: 2026-11-10
- Supersedes: None. Adds to the catalog in [0007](0007-automated-sky-catalog.md) and [0014](0014-atlas-table-names.md). Implements storage for [0066](0066-automated-candidate-detection.md).

## Context

Candidates are derived from every published frame of a grid. Adding one frame can change which detections link into which tracks, so a candidate is not an immutable fact like an observation row. Catalog rows in this repository are otherwise immutable, and a failed run must not damage published products. Candidates also need stable links so a person can share one.

## Decision

Store each detection run, and its candidates, in two additive tables, `atlas_candidate_runs` and `atlas_candidates`.

- A run is written in one transaction under the grid's advisory lock. A failed run rolls back and is recorded as a separate `failed` row.
- Readers use the newest `complete` run per grid, so an interrupted or failed run never changes what is shown.
- A run is skipped when its frame hash (frame IDs, ranker, algorithm version) matches the latest complete run.
- `candidate_key` is a hash of region, grid, the track's position at a fixed reference epoch (about 2 pixels), its velocity (coarse bin) and the algorithm's major version. It is stable across reruns of the same data and is the public ID in `/api/sky/candidates/<id>` and `?candidate=<id>`.
- All four ranker scores, the chosen ranker, motion significance and χ²/dof are stored with the evidence JSON, so comparisons are reproducible.
- Read-only routes: `GET /api/sky/candidates` (filters `region`, `grid`, `status`, `priority`; priority then score order) and `GET /api/sky/candidates/<id>`, validated with Effect Schema.

### Alternatives Considered

- **Upsert on `candidate_key`.** Rejected: when new frames change the tracks, candidates from older runs would remain as stale rows, and a failed update could leave a mix of old and new.
- **Store candidates inside observation metadata.** Rejected: observation rows are immutable and candidates span many observations.
- **A separate backend service.** Rejected: the existing Postgres and TanStack Start routes already serve the catalog.

## Consequences

- Old runs accumulate. Pruning is not implemented.
- Two tracks that hash to the same key in one run keep the better-ranked one.
- A key can change if a track crosses a rounding boundary between reruns with new data; identical data gives identical keys.
- The migration is additive and must run before generation, as for earlier tables.

### Status Notes

Superseded by [0055](0055-generation-scoped-candidate-catalog.md). It was migrated and tested locally and never rolled out.

### References

- [Specification](../references/specifications.md#candidate-detection), [schema](../../src/lib/database/schema.ts), [migration](../../migrations/20261109161242_candidate_detection/migration.sql), and the current [queries](../../src/lib/atlas/candidates.server.ts) and [tests](../../tests/candidates.test.ts), which now follow 0055.
