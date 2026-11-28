# Deployment

Tekong deploys only to production: Worker `tekong`, Container application `tekong-worker`, and the custom domain `tekong.dennise.me`. Previews and workers.dev routing are disabled. See [ADR 0073](../decisions/0073-custom-domains-only.md), [ADR 0094](../decisions/0094-production-only-deployments.md), and [ADR 0107](../decisions/0107-manual-deploys-from-any-branch.md).

## Automatic Deployment

- A push to `main` runs [`deploy.yml`](../../.github/workflows/deploy.yml). A manual workflow run deploys the selected branch to the same production identity.
- The workflow uses the GitHub `Production` environment. It writes the five application secrets (`AWS_ACCESS_KEY_ID`, `AWS_ENDPOINT_URL_S3`, `AWS_REGION`, `AWS_SECRET_ACCESS_KEY`, and `DATABASE_URL`) to an environment file and runs `just deploy`.
- `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` are separate repository secrets. Keep them out of the Worker secrets file, because every key in that file becomes a Worker secret.

## What `just deploy` Does

1. Installs dependencies with `just install` and builds the production output with `just build`.
2. Rejects any environment other than production and checks that each allowlisted secret is set and present in the environment file.
3. Applies migrations with `CI=true just migrate`. A failure stops the deployment; a failure after migration does not roll back the database.
4. Writes the allowlisted secrets to an owner-only temporary file under `.tmp/`, uploads the prebuilt output with `cf deploy --prebuilt --mode production`, and removes the file on exit.

To deploy from a workstation, create `.env.production` with the same five settings and run `just environment=production deploy`.

## Runtime Configuration

[`cloudflare.config.ts`](../../cloudflare.config.ts) defines the production Worker, the `tekong-worker` Container (`basic` instances, at most ten running), the `Worker` Durable Object, and the weekly metadata cron (`0 0 * * mon`). Development has no cron. Container instance names are routing identities:

- `region-0` through `region-7` are the reusable region and product slots.
- `index` runs observation metadata maintenance.
- `spectrum` serves Brightness measurements.

## Scientific Version Cutovers

The queue does not route between mixed scientific versions, so the application and Container image must change together when `src-worker/processing-version.json` changes.

1. Block new admissions by holding the admission advisory lock `620372028`, drain metadata work and hold the indexer lock `620372030`, and let queued and active jobs finish.
2. Deploy the matching application and Container image.
3. Wait until the new Container version serves 100% and older instances are inactive, then reopen admissions.

Committed generations from older versions stay readable. Older or untagged requests require a new request rather than Retry or Refresh.

Renaming Container instances follows the same pattern: drain queued and active jobs, let old supervisors retire their pending watches, and stop the old named instances before starting the new names. Stopped identities can stay listed in Cloudflare without consuming capacity. Do not delete database jobs or cached imagery. See [ADR 0101](../decisions/0101-eight-region-slots-in-ten-container-pool.md).

## Storage and Data

- On-demand assets live in the private `main` bucket under `regions/<region-id>/<version>/`. Before any bucket cleanup or migration, preserve objects referenced by committed generations and verify copies at unchanged keys.
- A production data reset truncates application tables and removes private `main` objects while workers are quiescent. It keeps the schema, migration history, credentials, and bucket binding. See [ADR 0095](../decisions/0095-retire-historical-data-adapters.md).

## Failure Recovery

Container capacity, restart, and health failures recover through bounded backoff without consuming scientific attempts or public quotas. The [worker recovery table](../../src-worker/README.md#container-failure-recovery) lists symptoms and operator actions. Record the environment and date of any rollout verification in the pull request or commit, not in these documents.
