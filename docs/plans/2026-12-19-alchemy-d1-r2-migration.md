# Alchemy, D1, and R2 Migration

Tekong has moved from the `cf` CLI, Neon Postgres, and Neon's S3-compatible storage to the Denizen stack: Alchemy deploys every Cloudflare resource, Infisical holds application secrets, the catalog lives in D1, objects live in R2, and shadcn/ui runs on Base UI. See decisions [0111](../decisions/0111-alchemy-and-infisical.md), [0112](../decisions/0112-d1-r2-and-data-bridge.md), [0113](../decisions/0113-base-ui.md), and [0114](../decisions/0114-backend-container.md). The code and the production data are ready; the cutover below switches the app. Delete this plan, and the migration script, a week after the cutover.

## Done

- `alchemy.run.ts`, the Justfile recipes, and the Alchemy Deployment, Quality Gate, and Security Checks workflows.
- The `tekong` Infisical project with `dev`, `staging`, and `prod` environments, and the GitHub machine identity, which trusts `main`. The app needs no secrets yet, so every environment is empty.
- The `ALCHEMY_PASSWORD` and `INFISICAL_IDENTITY_ID` repository secrets, and the `tekong-state` Alchemy state store in Cloudflare.
- The TypeScript and Python data layers on D1 and R2, the data bridge, and both test suites on in-memory SQLite.
- The Base UI components and call sites.
- The Python backend in `src/backend/`, the `tekong-backend` container on the `Backend` class, and the local data bridge, verified under `just start` by an index batch that wrote to local D1.
- [`scripts/migrate-neon.py`](../../scripts/migrate-neon.py), which bulk-imports the observation index through the D1 import API, upserts the small tables with bound parameters, copies the `main` bucket into R2 at identical keys, and verifies every row count, small-table row, observation partition, and object MD5. On December 20, 2026 it loaded a `staging` stage, whose app matched production on every catalog API response, map tile, and spectrum, and then the production D1 database and R2 bucket, which Alchemy created ahead of the app with `--include Database --include Bucket`.

## Cutover

Run these in order, with approval:

1. Check that Neon has no queued or active jobs and no running index scan, then run `scripts/migrate-neon.py --stage production sync` to bring over any rows or objects written since the load.
2. Push `main`. The workflow adopts the `tekong` Worker, creates the `tekong-backend` container, and binds D1 and R2. Requests written to Neon between the sync and the deploy are not copied, so run `verify` afterwards and `sync` again if Neon changed.
3. Check regions, products, tiles, and spectra on `tekong.dennise.me`.

## After a Week Without Rollback

The old release, its `tekong-worker` container application, and the Neon project stay in place for a rollback.

1. Delete the old `tekong-worker` container application, which the stack no longer manages.
2. Remove the `AWS_*` and `DATABASE_URL` secrets from the GitHub `Production` environment, and revoke the read-only Neon storage credential used for the copy.
3. Retire the Neon project, delete `scripts/migrate-neon.py`, and delete this plan.
