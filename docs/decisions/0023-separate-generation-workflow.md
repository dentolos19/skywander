# 0023. Separate generation from deployment

- Status: Superseded in part by 0027
- Date: 2026-10-24
- Execution amendment: Generation workflow and dispatch superseded by [0037](0037-remove-actions-image-pipeline.md) on 2026-11-09. Deployment remains independent; original rationale below is retained.
- Amendment: Relevant generation defaults are superseded by [the November 3 decision](0033-independent-generation-workloads.md); original rationale remains below.
- Supersedes: Combined workflow orchestration in [0015](0015-combined-release-workflow.md) and the generation-only input contract in [0019](0019-replace-active-workflows.md). Push/manual triggers and caches from [0018](0018-event-driven-ingestion.md), active cancellation, and workflow-and-branch concurrency from [0021](0021-branch-workflow-concurrency.md) remain.

## Context

The user requested separating generation from the deployment workflow. The combined workflow makes generation depend on deployment and uses a manual input to avoid redeploying during catch-up. Long-running ingestion and short deployment runs also share a cancellation group.

## Decision

Keep Cloudflare deployment in `deploy.yml` and move generation into `generate.yml`, named Atlas Generation. Preserve independent `main` push and manual triggers without a schedule. Each workflow can be dispatched without inputs. Generation migrates before processing and dispatches only itself for catch-up after successful progress and cache saving.

Retain the existing dependency and source caches, publication safeguards, and workflow-and-branch concurrency with active cancellation. Distinct workflow names isolate deployment from generation cancellation. Scope Actions write permission to generation, which needs it for continuation; deployment needs only Contents read permission.

### Alternatives Considered

Keeping both jobs in one workflow preserves the dependency and shared cancellation that the requested split removes. Triggering generation only after deployment completes would retain that coupling. Making generation manual-only would change the existing automatic ingestion policy beyond the requested separation.

## Consequences

Generation failures and catch-up runs no longer affect deployment status or cancellation. Pushes still start both workflows, which can run concurrently against the same Production resources. Both retain their migration steps, and schema-incompatible releases still need coordinated rollout. Publication locks and resumable assessments continue to protect generation; workflow separation does not isolate production data. Existing active runs of the old workflow are not changed by this local refactor.

### Status Notes

Accepted. Local implementation; hosted execution is unverified. Deployment migration placement is superseded by [ADR 0027](0027-migrate-before-deployment.md).

### References

- [Deployment](../../.github/workflows/deploy.yml) and [workflow tests](../../tests/test_workflow.py). Retired generation path: `.github/workflows/generate.yml`.
- [Workflow specification](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#deployment-and-generation-workflows).
- [Operations](https://github.com/dentolos19/skywander/blob/5428c80/src/backend/README.md#automation-and-rollout).
