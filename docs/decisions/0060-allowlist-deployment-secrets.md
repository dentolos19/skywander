# 0060. Allowlist Deployment Secrets

- Status: Superseded by 0111
- Date: 2026-11-13
- Preview amendment: [0061](0061-native-worker-previews.md) uses native encrypted upload bindings for Preview deployments. Production keeps the private temporary secrets file, and both paths retain the five-setting allowlist.
- Supersedes: Uploading the complete selected environment file and rejecting Cloudflare credentials in that file in [0026](0026-cloudflare-cli.md).

## Context

The user requested saving the Neon provisioning API key in local `.env` as well as GitHub. The deploy recipe previously passed the entire selected environment file to `cf deploy`, which uploads every entry as a Worker secret. A provisioning key must not become an application binding.

## Decision

Retain `.env` as the local configuration source, but generate a private temporary deployment file containing only `DATABASE_URL`, `AWS_ENDPOINT_URL_S3`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, and `AWS_REGION`. Pass that file to `cf deploy` and remove it on exit. Keep the existing nonempty-value checks and migrate-before-upload order. Provisioning credentials and Neon metadata remain available to local tooling without being uploaded to the Worker.

### Alternatives Considered

- Requiring separate provisioning files conflicts with the user's requested `.env` storage and leaves the full-file upload hazard in other environment files.
- Rejecting `NEON_API_KEY` would prevent the requested local configuration from being used with the deployment recipe.

## Consequences

The five app settings retain their existing names and Container forwarding. Additional `.env` entries are excluded from deployment by default. New application bindings must be deliberately added to the allowlist and its checks. Local `.env` is ignored by Git and stored with owner-only permissions. Filtering deployment secrets does not itself alter production data.

### Status Notes

The allowlisted deployment recipe ran in the November 13, 2026 [production deployment](../guides/deployment.md).

### References

- [Justfile](../../Justfile), [Deployment Safeguards](../../tests/test_workflow.py), and [Deployment Specification](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#deployment-and-generation-workflows).
- [Preview Setup](../guides/development.md) and [Isolated Branch Deployments](0059-isolated-branch-deployments.md).
