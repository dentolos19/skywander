# 0055. Generation-scoped candidate catalog and API

- Status: Accepted
- Date: 2026-11-12
- Supersedes: [0067 (run-scoped candidate catalog)](0067-run-scoped-candidate-catalog.md). Stored scores, evidence JSON, and stable candidate keys remain.

## Context

[ADR 0067](0067-run-scoped-candidate-catalog.md) keyed runs by a text region and grid and served "the newest complete run per grid" from global routes. On-demand results are instead scoped to a request and its committed generations ([0051](0051-generation-scoped-timelines.md)). The old tables had no link to them, and the merged schema no longer declared them. The detail route read the dropped `atlas_observations` table.

The production migration ledger of November 10, 2026 lists no candidate migration, and the [cutover record](../guides/deployment.md) lists five tables, none of them candidate tables. The local database held one synthetic demo run. No active code read the tables.

## Decision

Replace the two tables with request-scoped ones and serve candidates per generation.

- `atlas_candidate_runs` has one row per committed generation that was searched, with `request_id`, a unique `generation_id`, a status, and a summary holding the reason and message. `atlas_candidates` rows belong to a run.
- The run and its candidates are written in the generation's lease-fenced transaction, under a savepoint. If candidates cannot be stored, the generation still commits and the run is recorded as `failed`.
- `GET /api/sky/region-requests/<id>/candidates?snapshot=<uuid>` returns the run, a non-discovery notice, and up to 200 candidates with sky coordinates. It picks the generation by the map catalog's rule. A generation without a run returns `run: null`, meaning it was not searched.
- The migration drops the old tables if they exist and creates the new ones, so it applies whether or not the earlier candidate migration ran.

Candidates therefore appear and disappear with the imagery they were derived from, and a stale or cancelled attempt cannot publish them.

### Alternatives Considered

- **Alter the existing tables.** Rejected: fails where the earlier migration never ran.
- **Keep run selection by "newest complete run".** Rejected: a historical snapshot link would show candidates from a different generation.
- **Store candidates in the generation's `evidence` JSON.** Rejected: unindexed and unbounded in one row.

## Consequences

- The global `/api/sky/candidates` routes are removed. Rows from the fixed-region pipeline are not migrated.
- Runs accumulate with generations; pruning is not implemented.
- The production migration ran before version-7 worker admission on November 13, 2026. Older-version workers must still be drained before admitting a new scientific version.

### Status Notes

The candidate migrations and application deployed to production on November 13, 2026; see the [rollout record](../guides/deployment.md).

### References

- [Specification](../references/specifications.md#candidate-detection), [schema](../../src/lib/database/schema.ts), [migration](../../migrations/20261112044258_request_candidates/migration.sql).
- [Queries](../../src/lib/atlas/candidates.server.ts), [tests](../../tests/candidates.test.ts), [storage](../../src/backend/database.py).
- Detection: [0054](0054-request-scoped-candidate-detection.md).
