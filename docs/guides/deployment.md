# Deployment

A push to `main` deploys production once the [Quality Gate](../../.github/workflows/test.yml) passes. [Alchemy](https://alchemy.run) then builds the app, applies the migrations, and updates every resource declared in [`alchemy.run.ts`](../../alchemy.run.ts). Preview a deployment with `just plan`.

A second push waits for the running deployment, since stopping one halfway can leave it partly applied. A manual run of the workflow works only from `main`, the one branch the `Production` environment allows.

An image change replaces the containers 25% at a time, and the deployment waits up to ten minutes for it, so the saved state matches what runs. Changing only the `rollout` settings starts no rollout. See [ADR 0118](../decisions/0118-alchemy-audit-fixes.md) and [ADR 0119](../decisions/0119-container-rollout-state.md).

## Stages

`just environment=staging deploy` creates a separate copy of the app on a `workers.dev` URL, and `just environment=staging destroy` deletes it with its data.

Production's database, bucket, and Worker with its container are protected: a plan that would replace or delete them fails before anything changes, and the plan itself does not mention the protection. To do it on purpose, deploy without `protect` first.

Production also redirects the old domain, `tekong.dennise.me`, to the same page on `skywander.dennise.me`. To drop the redirect, remove `formerDomain` from `alchemy.run.ts` and deploy. See [ADR 0120](../decisions/0120-skywander-rebrand.md).

## Secrets

- Set `ALCHEMY_PASSWORD`, `CLOUDFLARE_ACCOUNT_ID`, and `CLOUDFLARE_API_TOKEN` in the shell. The token needs access to Workers Scripts, Durable Objects, D1, R2, Containers, and the zone's Workers routes.
- `ALCHEMY_PASSWORD` encrypts the secrets in the deployment state. Losing it loses them. The state is in the `denizen-state` Worker at `state.dennise.me`, which every project shares and the Denizen repository provisions.
- The app has no Infisical project, because it needs no secret from outside. Alchemy generates its one secret, `ADDRESS_KEY`, on a stage's first deployment and keeps it in the state. Losing it only restarts the visitor quotas. See [ADR 0117](../decisions/0117-no-infisical.md) and [ADR 0124](../decisions/0124-keyed-visitor-hashes.md).

## Drift

The [Alchemy Drift workflow](../../.github/workflows/drift.yml) fails, and GitHub emails the owner, when a resource was changed outside Alchemy (exit code 2) or could not be checked (3). Read the printed plan, then update `alchemy.run.ts` to keep the change or run `just deploy --detect-drift` to undo it. Pushes to `main` deploy with the same option.

## Scientific Version Cutovers

The queue does not route between versions, so the app and the container image must change together when a [version](../../src/backend/README.md#versions) changes.

1. Stop new work: insert the `atlas/requests` and `spherex/index` leases into `atlas_locks`, with an expiry past the cutover. Let queued and active jobs finish.
2. Deploy.
3. Wait until the new container version serves 100% and the older instances are inactive, then delete the leases.

Older results stay readable, and older requests need a new one instead of Retry or Refresh.

Renaming container instances follows the same steps. Stop the old instances before the new names start. Stopped names can stay listed in Cloudflare without using capacity. See [ADR 0101](../decisions/0101-eight-region-slots-in-ten-container-pool.md).

## Data

Migrations run before the new version serves traffic, so each one must work with the version already running. Export the database from the D1 dashboard before a risky migration. D1 Time Travel can restore an earlier point.

The bucket has no such history. Before cleaning or moving it, keep every object that a published result refers to, at the same key. Reset data only while no container is working, and keep the schema and migration history. See [ADR 0095](../decisions/0095-retire-historical-data-adapters.md).
