# 0019. Replace active workflow runs with newer runs

- Status: Superseded in part by 0021
- Date: 2026-10-17
- Amendment: Relevant generation defaults are superseded by [the November 3 decision](0033-independent-generation-workloads.md); original rationale remains below.
- Supersedes: Active-run preservation and the old generation-only input contract in [0015](0015-combined-release-workflow.md). Event triggers and dependency caches from [0018](0018-event-driven-ingestion.md) remain.

## Context

The user edited Cloudflare Deployment to set `cancel-in-progress: true` in its workflow-name concurrency group and renamed the manual input from `pipeline_only` to `generate`. Catch-up already dispatches `generate=true`. The user requested matching references, leaving the edited workflow as the source of truth.

## Decision

Document and test the edited workflow contract. A newer run cancels the active release or ingestion run in the shared group. The default pending queue remains. The Generate Only checkbox and `-f generate=true` skip Worker deployment; migration and ingestion still run. Catch-up uses the same input and branch.

Keep upload-before-publication, committed source assessments, and immutable published comparisons. Cache saving runs after processing failure but is skipped on cancellation. Automatic catch-up dispatches only after successful processing and cache saving.

### Alternatives Considered

Retaining active-run preservation or the previous input name would contradict the edited workflow. No alternate workflow policy is introduced by this reference update.

## Consequences

New work can interrupt deployment or ingestion. Interrupted uploads may leave unreferenced objects; published rows remain intact, and later ingestion resumes from committed assessments. Downloads not saved in an earlier cache snapshot may need fetching again. Canceling deployment does not roll back an already deployed Worker. Local checks validate configuration and references, not hosted cancellation timing or recovery.

### Status Notes

Accepted for active cancellation and publication safeguards. The concurrency group scope is superseded by [0021](0021-branch-workflow-concurrency.md); the generation-only input contract is superseded by [0023](0023-separate-generation-workflow.md).

### References

- [Workflow](../../.github/workflows/deploy.yml).
- [Release specification](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#deployment-and-generation-workflows).
- [Operations and CLI examples](https://github.com/dentolos19/skywander/blob/5428c80/src/backend/README.md#automation-and-rollout).
- [Workflow checks](../../tests/test_workflow.py).
