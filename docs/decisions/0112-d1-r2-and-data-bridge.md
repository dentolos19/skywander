# 0112. Store the Catalog in D1 and Objects in R2

- Status: Superseded in part by 0114
- Date: 2026-12-19
- Supersedes: The Neon Postgres catalog and private Neon `main` bucket of [0052](0052-private-main-bucket.md) and [0082](0082-s3-observation-index.md), and the Postgres session handling of [0010](0010-session-bound-pipeline-publication.md).

## Context

The catalog lived in Neon Postgres and the processed imagery in Neon's S3-compatible storage, both reached with credentials from the Worker and the Python container. Denizen keeps its data in D1 and R2. The user chose on December 19, 2026 to move Tekong to D1 and R2 as well.

D1 is SQLite: it has no interactive transactions, row locks, advisory locks, `SKIP LOCKED`, GiST indexes, or `jsonb`. Cloudflare Containers cannot use Worker bindings.

## Decision

- **Catalog**: D1, with the same table and column names. Migrations restart from one SQLite baseline plus an R*Tree table, `spherex_observation_bounds`, that replaces the GiST sky index. UUIDs are lowercase text, timestamps are ISO 8601 text with milliseconds, and JSON is stored as text.
- **Objects**: A private R2 bucket with the same `regions/<region-id>/<version>/` keys. The public SPHEREx archive is still read anonymously over S3.
- **Concurrency**: Related writes run as one atomic batch, with guard statements that abort it when a fence no longer holds. Workers claim jobs with one conditional `UPDATE ... RETURNING`. Lease rows in `atlas_locks` replace advisory locks: `atlas/requests` for request changes, `atlas/<version>` for work on one atlas version, and `spherex/index` for the indexer.
- **Data Bridge**: The Worker serves the container's requests to `data.tekong.internal` with its D1 and R2 bindings, over a small JSON protocol for queries, batches, and objects. Host-run Python uses the same protocol through a development-only route. Neither the Worker nor the container holds data credentials.

### Alternatives Considered

- **Keep Neon.** It needs no rewrite, but keeps two credentials in two runtimes and a separate provider outside Alchemy.
- **Give the container D1 and R2 API tokens.** The Cloudflare REST API is slower than bindings and would put account-wide credentials in the container.

## Consequences

- Every SQL statement was rewritten for SQLite, and both test suites run against in-memory SQLite without services.
- Publication can no longer hold a transaction open while it writes; a failed batch leaves nothing behind, but each batch must be self-contained.
- D1 limits a statement to 100 bound parameters and 100 KB, so bulk inserts bind rows as one JSON value.
- The production data must be copied from Neon before the cutover in the [migration plan](../plans/2026-12-19-alchemy-d1-r2-migration.md).

### References

- [Local Development](../guides/development.md#data-bridge).
- [Engineering Standards](../references/standards.md#d1-and-sqlite).
