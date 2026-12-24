# Deployment

[Alchemy](https://alchemy.run) deploys every Cloudflare resource from [`alchemy.run.ts`](../../alchemy.run.ts): the Worker on `skywander.dennise.me`, the D1 database, the R2 bucket, and the `skywander-backend` container on the `Backend` Durable Object class. It builds the Vite app, applies the migrations in `migrations/` to D1, and creates or updates everything in one step. See [ADR 0111](../decisions/0111-alchemy-and-infisical.md).

| Command                           | Action                                                               |
| --------------------------------- | -------------------------------------------------------------------- |
| `just plan`                       | Preview the changes `just deploy` would make, with the same options. |
| `just drift`                      | Report changes made outside Alchemy to the stage, without repairing. |
| `just deploy`                     | Deploy the `production` stage.                                       |
| `just environment=staging deploy` | Deploy a separate `staging` stage.                                   |
| `just environment=<name> destroy` | Delete every resource of a stage. Without `environment`, it refuses. |

## Stages

`environment` selects the stage. An empty environment or `production` deploys the `production` stage; any other name deploys its own stage. `workerName` in `alchemy.run.ts` is the only hard-coded name, and every resource name derives from it. In `production`, the app Worker is `skywander-app`, the container `skywander-backend`, and the database and bucket `skywander`. Every other stage appends its name, so the `staging` stage's Worker is `skywander-app-staging`, its container `skywander-backend-staging`, and its database and bucket `skywander-staging`. See [ADR 0115](../decisions/0115-new-app-worker.md). Only `production` is served on `skywander.dennise.me`; other stages use their `workers.dev` URL and have the weekly index cron but no custom domain.

`production` also holds `tekong.dennise.me`, the domain from when the app was called Space Tekong, and redirects it to the same page on `skywander.dennise.me`. The redirect is temporary: remove `formerDomain` from `alchemy.run.ts` and deploy to drop it. See [ADR 0120](../decisions/0120-skywander-rebrand.md).

Deployed stages keep their state in the `denizen-state` Worker at `state.dennise.me`, which every project shares and the Denizen repository provisions, so CI and every machine with the Cloudflare credentials use the same state. Secrets stored in state are encrypted with `ALCHEMY_PASSWORD`; keep it in a password manager, since losing it loses access to them. The deployment token needs access to Workers Scripts, Durable Objects, D1, R2, Containers, and the `skywander.dennise.me` zone's Workers routes.

## Secrets

No secret comes from outside, because D1 and R2 are bindings and the container reaches them through the Worker, so the app has no Infisical project. Its one secret, `ADDRESS_KEY`, hashes visitor addresses: Alchemy generates it on a stage's first deploy and keeps it, encrypted, in that stage's state. Losing it only restarts the visitor quotas. See [ADR 0124](../decisions/0124-keyed-visitor-hashes.md). The stack reads only the process environment: supply `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, and `ALCHEMY_PASSWORD` there. A secret from another service needs a source first, such as a new Infisical project. See [ADR 0117](../decisions/0117-no-infisical.md).

## Automatic Deployment

A push to `main` runs the [Alchemy Deployment workflow](../../.github/workflows/deploy.yml) after the [Quality Gate](../../.github/workflows/test.yml) passes. It uses the GitHub `Production` environment, sets the deployment credentials from repository secrets, and runs `just deploy --yes`, since a push to `main` approves the plan printed in the log. The `Production` environment allows only `main`, so a manual run from another branch fails before deploying. See [ADR 0111](../decisions/0111-alchemy-and-infisical.md) and [ADR 0117](../decisions/0117-no-infisical.md).

Deployments queue instead of cancelling: a second push waits for the running deploy, so a migration or container rollout is never interrupted. See [ADR 0118](../decisions/0118-alchemy-audit-fixes.md). Each deploy repairs drift before applying the code (`--detect-drift`), and a patched Alchemy waits up to ten minutes for a rolling container rollout to land so the saved state matches the live application. See [ADR 0119](../decisions/0119-container-rollout-state.md).

## Drift Check

The [Alchemy Drift workflow](../../.github/workflows/drift.yml) runs `just drift` every Saturday at 00:00 UTC and on demand. It reads the production stage and compares it with Cloudflare, so a dashboard edit to the Worker, D1, R2, domain, or container shows up within a week. It never repairs: the job fails with exit code 2 when it finds drift and 3 when an interrupted deploy left a resource unchecked, and GitHub emails the failure. Resolve drift by running `just deploy` to restore the declared state, or by updating `alchemy.run.ts` to match the intended change. The workflow does not use the `Production` environment and holds only the credentials the deployment job holds.

## Production Protection

In `production`, the D1 database, the R2 bucket, and the Worker, with its Durable Object classes and container, carry the `protect` removal policy. A plan that would replace or delete any of them fails before anything is applied, including a rename, a removed declaration, and `alchemy destroy`. The policy is not a prop, so a plan shows no change for it. To remove a protected resource on purpose, deploy once without the policy, then make the change. Other stages are not protected, so `just environment=staging destroy` still works.

## Runtime Configuration

The `skywander-backend` container runs `basic` instances, at most ten at a time, and the weekly metadata cron is `0 0 * * mon`. Local development has no cron. Container instance names are routing identities:

- `region-0` through `region-7` are the reusable region and product slots.
- `index` runs observation metadata maintenance.
- `spectrum` serves Brightness measurements.

An image change replaces the container's instances 25% at a time (`rollout`), not all at once, and its stdout and stderr ship to Workers Logs (`observability.logs`), so container failures are searchable in the dashboard and with `alchemy logs`. Changing only `rollout` does not start a rollout. `GET /api/sky/spectrum` allows 20 cache-missing requests per minute per client address through the `THROTTLE` binding and answers 429 with `Retry-After: 60` beyond that. Answers served from the edge cache are never counted. `GET /api/sky/lookup`, `GET /api/sky/region-estimate`, and each catalog of `GET /api/sky/overlay` use the same binding with their own counts. See [ADR 0118](../decisions/0118-alchemy-audit-fixes.md), [ADR 0122](../decisions/0122-opening-view-and-label-density.md), and [ADR 0123](../decisions/0123-next-steps-and-overlay-limit.md).

## Scientific Version Cutovers

The queue does not route between mixed scientific versions, so the application and Container image must change together when `src/backend/processing-version.json` changes.

1. Block new admissions by holding the `atlas/requests` lease in `atlas_locks`, drain metadata work and hold the `spherex/index` lease, and let queued and active jobs finish. Insert each lease with an expiry past the cutover, and delete it to reopen.
2. Deploy the matching application and Container image.
3. Wait until the new Container version serves 100% and older instances are inactive, then reopen admissions.

Committed generations from older versions stay readable. Older or untagged requests require a new request rather than Retry or Refresh.

Renaming Container instances follows the same pattern: drain queued and active jobs, let the old supervisors finish, and stop the old named instances before starting the new names. Stopped identities can stay listed in Cloudflare without consuming capacity. Do not delete database jobs or cached imagery. See [ADR 0101](../decisions/0101-eight-region-slots-in-ten-container-pool.md).

## Storage and Data

- On-demand assets live in the private R2 bucket under `regions/<region-id>/<version>/`. Before any bucket cleanup or migration, preserve objects referenced by committed generations and verify copies at unchanged keys.
- A production data reset truncates application tables and removes the bucket's objects while workers are quiescent. It keeps the schema, migration history, and bindings. See [ADR 0095](../decisions/0095-retire-historical-data-adapters.md).

## Failure Recovery

Container capacity, restart, and health failures recover through bounded backoff without consuming scientific attempts or public quotas. The [worker recovery table](../../src/backend/README.md#container-failure-recovery) lists symptoms and operator actions. Record the environment and date of any rollout verification in the pull request or commit, not in these documents.
