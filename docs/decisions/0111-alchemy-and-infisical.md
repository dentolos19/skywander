# 0111. Deploy With Alchemy and Infisical

- Status: Superseded in part by 0114 and 0115
- Date: 2026-12-19
- Supersedes: [0026](0026-cloudflare-cli.md), [0027](0027-migrate-before-deployment.md), and [0060](0060-allowlist-deployment-secrets.md); manual deploys from any branch in [0107](0107-manual-deploys-from-any-branch.md); and the single production identity in [0094](0094-production-only-deployments.md) and [0073](0073-custom-domains-only.md), for stages deployed from a workstation. The workflow still deploys only production on its custom domain.

## Context

Tekong deployed with the `cf` CLI from `cloudflare.config.ts`, applied Postgres migrations itself before uploading, and wrote an allowlist of five secrets from the GitHub `Production` environment to a temporary file. Denizen, the user's other Cloudflare app, deploys with Alchemy and reads its secrets from Infisical. The user asked on December 19, 2026 to align Tekong with Denizen.

## Decision

[`alchemy.run.ts`](../../alchemy.run.ts) declares every resource: the Worker on `tekong.dennise.me`, the D1 database with its migrations, the R2 bucket, and the `tekong-worker` container on the `Worker` Durable Object class, with the weekly index cron. `just plan`, `just deploy`, and `just destroy` run Alchemy for a stage chosen by `environment`. The `production` stage adopts the Worker and container deployed before Alchemy under their existing names; other stages append their name and use `workers.dev`.

Application secrets live in the `tekong` Infisical project, `prod` for production and `dev` for every other stage. Stages other than production read a local `.env` instead when one exists. Deployed state lives in the `tekong-state` Worker, encrypted with `ALCHEMY_PASSWORD`; `alchemy dev` keeps its state on the machine.

The workflow keeps the GitHub `Production` environment and its push trigger on `main`. It logs into Infisical with GitHub's OIDC token, and that identity trusts only `main`, so a manual run from another branch cannot deploy. It deploys only after the Quality Gate passes.

### Alternatives Considered

- **Keep the `cf` CLI.** It works, but Tekong would be the only project on it, and D1 and R2 would need separate provisioning.
- **Trust every branch in Infisical to keep ADR 0107.** Denizen trusts only `main`, and with D1 migrations applied by every deploy, a stray branch can change the production schema.

## Consequences

- One file describes the infrastructure, and a stage is one command away for testing.
- Manual runs deploy only `main`. Trust another branch in the Infisical identity to restore ADR 0107.
- Losing `ALCHEMY_PASSWORD` loses access to the secrets stored in state.
- The `AWS_*` and `DATABASE_URL` secrets in the GitHub `Production` environment become unused after the cutover in the [migration plan](../plans/2026-12-19-alchemy-d1-r2-migration.md).

### References

- [Deployment](../guides/deployment.md).
- [Alchemy Deployment Workflow](../../.github/workflows/deploy.yml).
