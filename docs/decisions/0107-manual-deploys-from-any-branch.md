# 0107. Allow Manual Production Deploys From Any Branch

- Status: Superseded in part by 0111
- Date: 2026-11-17
- Supersedes: The `main`-only manual dispatch restriction in [0094](0094-production-only-deployments.md). Its preview removal, single production identity, and push trigger remain.

## Context

ADR 0094 limited production deployment to `main`, including manual workflow runs, through a job-level `github.ref == 'refs/heads/main'` condition. The user removed that condition on November 15, 2026 in commit `8369439` and confirmed on November 17, 2026 that it should stay removed. No further reason was recorded.

## Decision

Pushes still deploy only from `main`. A manual `workflow_dispatch` run deploys the selected ref to the existing Production environment, Worker `tekong`, Container `tekong-worker`, and `https://tekong.dennise.me`. Preview intent and nonproduction environments remain rejected.

### Alternatives Considered

- **Restore the `main`-only condition.** Offered and declined by the user.

## Consequences

- Anyone with permission to run the workflow can publish any branch to production, including its database migrations.
- The GitHub Production environment is the only remaining gate on manual runs; protection rules there, such as required reviewers or branch rules, would restore a check without changing the workflow.
- Production can run code that is not on `main` until the next push to `main` redeploys it.

### References

- [Deployment Specification](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#deployment-and-generation-workflows).
- [Workflow](../../.github/workflows/deploy.yml).
- [ADR 0094](0094-production-only-deployments.md).
