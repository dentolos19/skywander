# Deployment

[Alchemy](https://alchemy.run) deploys every Cloudflare resource from [`alchemy.run.ts`](../../alchemy.run.ts): the Worker on `tekong.dennise.me`, the D1 database, the R2 bucket, and the `tekong-backend` container on the `Backend` Durable Object class. It builds the Vite app, applies the migrations in `migrations/` to D1, and creates or updates everything in one step. See [ADR 0111](../decisions/0111-alchemy-and-infisical.md).

| Command                           | Action                                                               |
| --------------------------------- | -------------------------------------------------------------------- |
| `just plan`                       | Preview the changes `just deploy` would make, with the same options. |
| `just deploy`                     | Deploy the `production` stage with Infisical's `prod` secrets.       |
| `just environment=staging deploy` | Deploy a separate `staging` stage with Infisical's `dev` secrets.    |
| `just environment=<name> destroy` | Delete every resource of a stage. Without `environment`, it refuses. |

## Stages

`environment` selects the stage. An empty environment or `production` deploys the `production` stage; any other name deploys its own stage. `workerName` in `alchemy.run.ts` is the only hard-coded name, and every resource name derives from it. In `production`, the app Worker is `tekong-app`, the container `tekong-backend`, and the database and bucket `tekong`. Every other stage appends its name, so the `staging` stage's Worker is `tekong-app-staging`, its container `tekong-backend-staging`, and its database and bucket `tekong-staging`. See [ADR 0115](../decisions/0115-new-app-worker.md). Only `production` is served on `tekong.dennise.me`; other stages use their `workers.dev` URL and have the weekly index cron but no custom domain.

Deployed stages keep their state in Cloudflare, in the `tekong-state` Worker, so CI and every machine with the Cloudflare credentials share it. Secrets stored in state are encrypted with `ALCHEMY_PASSWORD`; keep it in a password manager, since losing it loses access to them. The deployment token needs access to Workers Scripts, Durable Objects, D1, R2, Containers, and the `tekong.dennise.me` zone's Workers routes.

## Secrets

Application secrets live in the `tekong` project in [Infisical](https://infisical.com): the `production` stage reads the `prod` environment, and every other stage reads `dev` unless a local `.env` exists. `production` never reads `.env`. The app currently needs no secrets of its own, because D1 and R2 are bindings and the container reaches them through the Worker. Add any new key to the Worker's `env` in `alchemy.run.ts` and to both Infisical environments.

Supply `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, and `ALCHEMY_PASSWORD` through the process environment. Locally, connect a machine identity once with `bunx alchemy profile edit --add Infisical`.

## Automatic Deployment

A push to `main` runs the [Alchemy Deployment workflow](../../.github/workflows/deploy.yml) after the [Quality Gate](../../.github/workflows/test.yml) passes. It uses the GitHub `Production` environment, sets the deployment credentials from repository secrets, logs into Infisical with its OIDC token through the machine identity in `INFISICAL_IDENTITY_ID`, and runs `just deploy --yes`, since a push to `main` approves the plan printed in the log. A manual run deploys the selected branch, but the Infisical identity trusts only `main`, so a manual run from another branch fails before deploying. See [ADR 0111](../decisions/0111-alchemy-and-infisical.md).

## Runtime Configuration

The `tekong-backend` container runs `basic` instances, at most ten at a time, and the weekly metadata cron is `0 0 * * mon`. Local development has no cron. Container instance names are routing identities:

- `region-0` through `region-7` are the reusable region and product slots.
- `index` runs observation metadata maintenance.
- `spectrum` serves Brightness measurements.

## Scientific Version Cutovers

The queue does not route between mixed scientific versions, so the application and Container image must change together when `src/backend/processing-version.json` changes.

1. Block new admissions by holding the `atlas/requests` lease in `atlas_locks`, drain metadata work and hold the `spherex/index` lease, and let queued and active jobs finish. Insert each lease with an expiry past the cutover, and delete it to reopen.
2. Deploy the matching application and Container image.
3. Wait until the new Container version serves 100% and older instances are inactive, then reopen admissions.

Committed generations from older versions stay readable. Older or untagged requests require a new request rather than Retry or Refresh.

Renaming Container instances follows the same pattern: drain queued and active jobs, let old supervisors retire their pending watches, and stop the old named instances before starting the new names. Stopped identities can stay listed in Cloudflare without consuming capacity. Do not delete database jobs or cached imagery. See [ADR 0101](../decisions/0101-eight-region-slots-in-ten-container-pool.md).

## Storage and Data

- On-demand assets live in the private R2 bucket under `regions/<region-id>/<version>/`. Before any bucket cleanup or migration, preserve objects referenced by committed generations and verify copies at unchanged keys.
- A production data reset truncates application tables and removes the bucket's objects while workers are quiescent. It keeps the schema, migration history, and bindings. See [ADR 0095](../decisions/0095-retire-historical-data-adapters.md).

## Failure Recovery

Container capacity, restart, and health failures recover through bounded backoff without consuming scientific attempts or public quotas. The [worker recovery table](../../src/backend/README.md#container-failure-recovery) lists symptoms and operator actions. Record the environment and date of any rollout verification in the pull request or commit, not in these documents.
