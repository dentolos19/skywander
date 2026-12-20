# Alchemy, D1, and R2 Migration

Tekong has moved from the `cf` CLI, Neon Postgres, and Neon's S3-compatible storage to the Denizen stack: Alchemy deploys every Cloudflare resource, Infisical holds application secrets, the catalog lives in D1, objects live in R2, and shadcn/ui runs on Base UI. See decisions [0111](../decisions/0111-alchemy-and-infisical.md), [0112](../decisions/0112-d1-r2-and-data-bridge.md), [0113](../decisions/0113-base-ui.md), [0114](../decisions/0114-backend-container.md), and [0115](../decisions/0115-new-app-worker.md). Production switched on December 20, 2026. What remains is the cleanup a week later, after which this plan and the migration script are deleted.

## Done

- `alchemy.run.ts`, the Justfile recipes, and the Alchemy Deployment, Quality Gate, and Security Checks workflows.
- The `tekong` Infisical project with `dev`, `staging`, and `prod` environments, and the GitHub machine identity, which trusts `main`. The app needs no secrets yet, so every environment is empty.
- The `ALCHEMY_PASSWORD` and `INFISICAL_IDENTITY_ID` repository secrets, and the `tekong-state` Alchemy state store in Cloudflare.
- The TypeScript and Python data layers on D1 and R2, the data bridge, and both test suites on in-memory SQLite.
- The Base UI components and call sites.
- The Python backend in `src/backend/`, the `tekong-backend` container on the `Backend` class, and the local data bridge, verified under `just start` by an index batch that wrote to local D1.
- [`scripts/migrate-neon.py`](../../scripts/migrate-neon.py), which bulk-imports the observation index through the D1 import API, upserts the small tables with bound parameters, copies the `main` bucket into R2 at identical keys, and verifies every row count, small-table row, observation partition, and object MD5. On December 20, 2026 it loaded a `staging` stage, whose app matched production on every catalog API response, map tile, and spectrum, and then the production D1 database and R2 bucket, which Alchemy created ahead of the app with `--include Database --include Bucket`.

## Cutover

On December 20, 2026, with no queued or active jobs in Neon:

1. The `tekong-app` Worker and `tekong-backend` container deployed from a workstation on `workers.dev` only, and matched the old release on every catalog API response, map tile, and spectrum.
2. The `tekong.dennise.me` custom domain moved from `tekong` to `tekong-app` at 11:02 SGT, with no failed requests, and `verify` confirmed that Neon took no writes before the move.
3. The old `tekong` Worker's weekly cron was removed, so it no longer indexes into Neon.

To roll back within the week, move the domain back with `PUT /accounts/{account}/workers/domains` (`service: "tekong"`, `override_existing_origin: true`) and restore its `0 0 * * mon` schedule. Requests made after the cutover exist only in D1.

## After a Week Without Rollback

1. Delete the old `tekong` Worker and its `tekong-worker` container application.
2. Remove the `AWS_*` and `DATABASE_URL` secrets from the GitHub `Production` environment, and revoke the read-only Neon storage credential used for the copy.
3. Destroy the `staging` stage used for the rehearsal with `just environment=staging destroy`.
4. Retire the Neon project, delete `scripts/migrate-neon.py`, and delete this plan.
