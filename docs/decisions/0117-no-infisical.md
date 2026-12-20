# 0117. Deploy Without Infisical

- Status: Accepted
- Date: 2026-12-20
- Supersedes: The `tekong` Infisical project and the OIDC login in [0111](0111-alchemy-and-infisical.md).

## Context

Since [0111](0111-alchemy-and-infisical.md), the stack read application secrets from the `tekong` Infisical project, and the workflow logged into Infisical with GitHub's OIDC token through the machine identity in `INFISICAL_IDENTITY_ID`. The project never held a key: D1 and R2 are bindings, and the backend container reaches them through the Worker. The user asked on December 20, 2026 to delete the project and the `INFISICAL_IDENTITY_ID` secret.

## Decision

- **Secrets**: [`alchemy.run.ts`](../../alchemy.run.ts) reads only the process environment, which holds `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, and `ALCHEMY_PASSWORD`. There is no Infisical provider, `.env` lookup, or `@alchemy.run/infisical` dependency.
- **Workflow**: The deployment job drops the `id-token: write` permission and `INFISICAL_IDENTITY_ID`. The `tekong` Infisical project and the repository secret are deleted.
- **Branches**: The Infisical identity trusted only `main`. The GitHub `Production` environment's deployment branch policy already allows only `main`, so a manual run from another branch still cannot deploy.

### Alternatives Considered

- **Keep the empty project for future secrets.** It costs a project, a machine identity, and an OIDC login for no secret today, unlike the other apps without secrets.

## Consequences

- Adding a secret means choosing a source first: a new Infisical project, as in the other apps, or a GitHub repository secret passed through the process environment.
- Nothing else changes for local development: `just start` needs no secrets.

### References

- [Deployment](../guides/deployment.md#secrets).
- [Alchemy Deployment Workflow](../../.github/workflows/deploy.yml).
