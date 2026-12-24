# 0027. Migrate inside the deploy recipe before uploading

- Status: Superseded by 0111
- Date: 2026-11-01
- Supersedes: Deployment migration ordering in [0015](0015-combined-release-workflow.md), migration placement in [0023](0023-separate-generation-workflow.md), and the deploy-before-migrate requirement in [0026](0026-cloudflare-cli.md).

## Context

The user requested the website reference's deployment recipe across projects: database migration belongs inside `just deploy`, before the Worker upload. Previously, only the deployment workflow migrated, after uploading; direct recipe invocations did not migrate.

## Decision

After building and validating the selected secrets file, `just deploy` invokes the existing migration recipe with the same environment selector before uploading. Set `CI=true` only for that child command to skip local Docker startup and teardown. A migration failure stops the upload. The deployment workflow runs `just deploy` without an additional migration step. Independent generation keeps its existing migration step.

### Alternatives Considered

Keeping migration as a separate workflow step would leave direct deployments without schema preparation and would duplicate migration when the recipe owns it.

## Consequences

Local and hosted deployment use the same ordering. Database changes can reach the running application before the new Worker is uploaded; use backward-compatible schema changes and coordinate incompatible releases. An upload failure does not roll back a successful migration. Generation remains independent and shares the same Production database.

### Status Notes

Implemented locally; production rollout is unverified.

### References

- [Justfile](../../Justfile) and [deployment workflow](../../.github/workflows/deploy.yml).
- [Workflow specification](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#deployment-and-generation-workflows), [development guide](../guides/development.md), and [workflow tests](../../tests/test_workflow.py).
