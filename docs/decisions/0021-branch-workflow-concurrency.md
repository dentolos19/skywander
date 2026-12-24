# 0021. Group workflow runs by branch

- Status: Accepted
- Date: 2026-10-17
- Isolation amendment: [0059](0059-isolated-branch-deployments.md) replaces shared Production targeting for non-main manual deployments with isolated branch resources; the concurrency rule remains.
- Workflow amendment: [0023](0023-separate-generation-workflow.md) applies the same grouping to independent deployment and generation workflows, replacing the generation-only input contract.
- Supersedes: The workflow-only group scope in [0019](0019-replace-active-workflows.md).

## Context

The user requested the same workflow-and-branch concurrency group across all projects except +ONE. Space Tekong previously shared one group across branches.

## Decision

Use `${{ github.workflow }}-${{ github.ref_name }}` with `cancel-in-progress: true`. Keep the existing default pending queue and generation-only dispatch contract. A newer run cancels active work in the same workflow and branch; different branches have separate groups.

### Alternatives Considered

Retaining a workflow-only group would continue cancellation across branches and conflict with the requested convention.

## Consequences

Branches can run concurrently while targeting the same Production resources. A concurrency group does not isolate their data. Cancellation can still interrupt deployment or ingestion within one branch; retain the existing publication and recovery safeguards.

### Status Notes

Hosted behavior is unverified.

### References

- [Release specification](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#automatic-ingestion-catch-up).
- [Deployment](../../.github/workflows/deploy.yml) and [tests](../../tests/test_workflow.py). The generation workflow was removed by [0037](0037-remove-actions-image-pipeline.md).
- [GitHub concurrency documentation](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency).
