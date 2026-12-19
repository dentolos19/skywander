# Alchemy, D1, and R2 Migration

Tekong has moved from the `cf` CLI, Neon Postgres, and Neon's S3-compatible storage to the Denizen stack: Alchemy deploys every Cloudflare resource, Infisical holds application secrets, the catalog lives in D1, objects live in R2, and shadcn/ui runs on Base UI. See decisions [0111](../decisions/0111-alchemy-and-infisical.md), [0112](../decisions/0112-d1-r2-and-data-bridge.md), [0113](../decisions/0113-base-ui.md), and [0114](../decisions/0114-backend-container.md). The code is ready, but production still runs the Neon-backed release. Delete this plan after the cutover.

## Done

- `alchemy.run.ts`, the Justfile recipes, and the Alchemy Deployment, Quality Gate, and Security Checks workflows.
- The `tekong` Infisical project with `dev`, `staging`, and `prod` environments, and the GitHub machine identity, which trusts `main`. The app needs no secrets yet, so every environment is empty.
- The `ALCHEMY_PASSWORD` and `INFISICAL_IDENTITY_ID` repository secrets, and the `tekong-state` Alchemy state store in Cloudflare.
- The TypeScript and Python data layers on D1 and R2, the data bridge, and both test suites on in-memory SQLite.
- The Base UI components and call sites.
- The Python backend in `src/backend/`, the `tekong-backend` container on the `Backend` class, and the local data bridge, verified under `just start` by an index batch that wrote to local D1.

## Remaining Work

1. **Data Migration Script**: Write `scripts/migrate-neon.py`. It reads every Neon table with `uv run --with psycopg`, converts UUIDs to lowercase text, timestamps to ISO 8601 with milliseconds, `jsonb` to JSON text, and booleans to `0` and `1`, and loads the rows into the stage's D1 database in batches under D1's parameter and size limits. `spherex_observations` rows get new integer ids from D1, so the R*Tree triggers fill `spherex_observation_bounds`. It then copies every object from the Neon bucket into R2 at identical keys and verifies sizes and ETags. Run it against a `staging` stage first.
2. **Plan**: On December 20, 2026, `just plan` bootstrapped the `tekong-state` store and showed D1, R2, and the app Worker to create. That plan predates [0114](../decisions/0114-backend-container.md): the container is now created as `tekong-backend` instead of adopting `tekong-worker`. The plan does not look up the existing `tekong` Worker; the stack's adopt policy should take it over on deploy instead of failing. Run `just plan` again just before the cutover.

## Cutover

Run these in order, with approval, while workers are quiescent:

1. Block admissions and indexing on the old release, and let active jobs finish.
2. Run `scripts/migrate-neon.py` against production.
3. Run `just deploy`, then check regions, products, spectra, and the weekly index on `tekong.dennise.me`.
4. Delete the old `tekong-worker` container application, which the stack no longer manages.
5. Remove the `AWS_*` and `DATABASE_URL` secrets from the GitHub `Production` environment, delete the stale values from local `.env` and `.env.production`, and retire the Neon project after a week without rollback.
