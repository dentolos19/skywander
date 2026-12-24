# 0026. Use the Cloudflare CLI for Worker configuration

- Status: Superseded by 0111
- Date: 2026-11-01
- Branch amendment: [ADR 0059](0059-isolated-branch-deployments.md) replaces the fixed Worker identity for preview mode; production identity and the app-only secrets contract remain.
- Secrets amendment: [ADR 0060](0060-allowlist-deployment-secrets.md) replaces full-file upload with an allowlisted temporary file, so local provisioning credentials can remain in `.env` without becoming Worker bindings.

## Context

The website reference moved its Worker configuration and deployment from Wrangler to the Cloudflare CLI. Tekong must preserve its existing Worker identity, domain, bindings, independent generation workflow, and deploy-before-migrate order.

## Decision

Use `cloudflare.config.ts` and the Cloudflare Vite plugin with `cf` for development, builds, types, and prebuilt deployments. The five database and storage settings are declared as Worker secrets. The deployment workflow writes those settings to an environment file, and `just deploy` passes that file to `cf deploy`. Cloudflare account and API credentials remain separate. Continue migrating after deployment and running generation independently as described in [0023](0023-separate-generation-workflow.md).

### Alternatives Considered

Keeping Wrangler would preserve the previous CLI but leave Tekong's tooling different from the requested website reference. A shared file containing Cloudflare API credentials would expose those credentials as Worker secrets because `cf deploy` uploads every key.

## Consequences

The Cloudflare CLI and Vite integration are beta and may change. A selected local environment file must contain the five production settings and must not contain Cloudflare account or API credentials. Existing production resources and data are not modified by this local configuration change. The deployment must be verified in the hosted environment after rollout.

### Status Notes

Accepted. Implemented locally; production deployment is unverified. Deployment migration ordering is superseded by [ADR 0027](0027-migrate-before-deployment.md).

### References

- [Deployment workflow](../../.github/workflows/deploy.yml), [configuration](../../cloudflare.config.ts), and [Justfile](../../Justfile).
- [Deployment specification](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#deployment-and-generation-workflows) and [development guide](../guides/development.md).
- [Cloudflare migration guide](https://developers.cloudflare.com/cf/wrangler/migrate/).
