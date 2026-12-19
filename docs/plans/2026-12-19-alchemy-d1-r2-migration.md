# Alchemy, D1, and R2 Migration

Tekong moves from the `cf` CLI, Neon Postgres, and Neon's S3-compatible storage to the Denizen stack: Alchemy deploys every Cloudflare resource from [`alchemy.run.ts`](../../alchemy.run.ts), Infisical holds application secrets, the catalog moves to D1, objects move to R2, and shadcn/ui moves from Radix UI to Base UI. Production is not deployed until the cutover below.

## Foundation

These parts are already in place:

- [`alchemy.run.ts`](../../alchemy.run.ts) declares the `tekong` Worker on `tekong.dennise.me`, the `tekong` D1 database (migrations in `migrations/`), the `tekong` R2 bucket, and the `tekong-worker` container on the `Worker` Durable Object class, with the weekly index cron. Production adopts the live Worker and container.
- [`schema.ts`](../../src/lib/database/schema.ts) is the SQLite schema. Table and column names are unchanged; the migrations restart from one SQLite baseline plus the `spherex_observation_bounds` R*Tree migration.
- The `Justfile` runs `alchemy dev`, `alchemy plan`, `alchemy deploy`, and `alchemy destroy`. Compose, Postgres, S3Mock, `cloudflare.config.ts`, and `.env.template` are gone.

## SQLite Conventions

- **Identifiers**: UUIDs are lowercase text.
- **Timestamps**: UTC ISO 8601 text with milliseconds, such as `2026-12-19T10:27:21.000Z`, the format of `Date.prototype.toISOString`. Write the current time in SQL with `strftime('%Y-%m-%dT%H:%M:%fZ','now')` (exported as `now` from `schema.ts`) and offsets with modifiers, such as `strftime('%Y-%m-%dT%H:%M:%fZ','now','-30 seconds')`. Compare timestamps as text only in this format.
- **JSON**: Stored as text. Use `->` and `->>`, `json_extract`, `json_object`, `json_array`, `json_group_array`, `json_each`, `json_array_length`, `json_type`, `json_set`, and `json_insert`. `jsonb_*` functions, `?`, and `::jsonb` casts do not exist.
- **Lists**: Bind a list as one JSON string and expand it with `json_each(?)` instead of `ANY(...)` or `ARRAY[...]`. D1 allows at most 100 bound parameters and 100 KB per statement, so chunk bulk inserts.
- **Casts and Math**: Use `CAST(x AS REAL)` or `CAST(x AS INTEGER)`. SQLite's math functions (`cos`, `sin`, `radians`, `sqrt`) are available. Booleans are `0` and `1`.
- **Locking**: D1 runs one statement at a time and has no row locks, advisory locks, or interactive transactions. Claim work with one conditional `UPDATE ... WHERE id=(SELECT ... LIMIT 1) RETURNING *`. Replace `pg_advisory_lock` with a lease row in `atlas_locks` (insert, or take over an expired lease, with the caller's token, then renew and release with the same token). Write several statements atomically as one batch.
- **Sky Search**: `spherex_search` and `spherex_index_status` were Postgres functions and are now inline SQL. Join `spherex_observation_bounds` on `id=o.id`, filter it with the query box `min_x<=qx+qc AND max_x>=qx-qc` (and the same for `y` and `z`), then keep the exact dot-product, time, wavelength, release, and published-scan conditions from the old function in [the observation index migration](https://github.com/dentolos19/tekong/blob/63382f1/migrations/20261115030947_observation_index/migration.sql).

## Data Bridge

The Python container cannot use Worker bindings, so it reaches D1 and R2 through the Worker. `Worker` in [`worker.ts`](../../src/lib/atlas/worker.ts) intercepts the container's plain HTTP requests to `data.tekong.internal` with `outboundByHost` and serves them with `env.DATABASE` and `env.BUCKET`. The container receives `TEKONG_DATA_URL=http://data.tekong.internal`. Host-run Python (`just worker`, `just index`) uses the same protocol at `http://localhost:3000/api/internal/data`, a route that exists only in development builds.

| Request                        | Body                                                | Response                                                                                                          |
| ------------------------------ | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `POST /query`                  | `{"sql": "...", "params": [...]}`                   | `{"rows": [{...}], "changes": 0}`                                                                                 |
| `POST /batch`                  | `{"statements": [{"sql": "...", "params": [...]}]}` | `{"results": [{"rows": [...], "changes": 0}]}`, applied atomically                                                |
| `GET /objects/<key>`           |                                                     | Object bytes with `ETag`, `Content-Type`, and `Content-Length`; honors `Range` and `If-Match`; `404` when missing |
| `HEAD /objects/<key>`          |                                                     | The same headers, plus `Last-Modified`                                                                            |
| `PUT /objects/<key>`           | Object bytes with `Content-Type`                    | `{"etag": "..."}`                                                                                                 |
| `DELETE /objects/<key>`        |                                                     | `204`                                                                                                             |
| `GET /objects?prefix=&cursor=` |                                                     | `{"objects": [{"key", "size", "etag", "uploaded"}], "cursor": "...", "truncated": false}`                         |

Parameters are JSON values: strings, numbers, `null`, and booleans (bound as `0` and `1`). Keys are percent-encoded path segments under `objects/`. Errors return a non-2xx status with `{"error": "..."}`. The public SPHEREx archive (`nasa-irsa-spherex`) is still read anonymously over S3; only Tekong's own bucket moves behind the bridge.

## Workstreams

1. **TypeScript Data Layer**: `database.server.ts` on `drizzle-orm/d1` with `env.DATABASE`; every SQL statement under `src/` rewritten for SQLite; `manifest.server.ts` and other object reads on `env.BUCKET`; the bridge handler and development route; tests on `bun:sqlite` with the migrations applied; `postgres` and `aws4fetch` removed.
2. **Python Worker**: `src-worker/database.py` and a storage module speaking the bridge protocol, with a SQLite file backend for tests; every SQL statement in `src-worker/` rewritten for SQLite; transactions, `FOR UPDATE`, `SKIP LOCKED`, and advisory locks replaced as above; `psycopg` removed and `boto3` kept only for the public archive; Python tests passing.
3. **Base UI**: shadcn/ui components regenerated on Base UI, matching Denizen, with call sites updated and `radix-ui` removed.
4. **Delivery and Documentation**: Quality Gate, Security Checks, and Alchemy Deployment workflows; gitleaks configuration and `.github/SECURITY.md`; Infisical project; GitHub secrets; guides, README, AGENTS.md, and decisions 0111 to 0113.

## Cutover

Run these in order once the workstreams land, with the old Neon credentials in `.env.production`:

1. `just plan` shows the Worker and container adopted, and D1 and R2 created, with nothing else replaced.
2. Copy the catalog and objects with `scripts/migrate-neon.py`, which exports every Neon table into the new D1 database and copies the Neon bucket into R2.
3. `just deploy`, then check regions, products, spectra, and the weekly index on `tekong.dennise.me`.
4. Remove the `AWS_*` and `DATABASE_URL` Production environment secrets from GitHub, and retire the Neon project after a week without rollback.
