# 0011. Automatic catch-up for capped ingestion runs

- Status: Superseded by 0037
- Date: 2026-10-12
- Current workflow and dispatch policy: [ADR 0023](0023-separate-generation-workflow.md). Cancellation follows [ADR 0019](0019-replace-active-workflows.md), with group scope from [ADR 0021](0021-branch-workflow-concurrency.md).
- Workflow history: [ADR 0015](0015-combined-release-workflow.md) moved continuation to `deploy.yml`; [ADR 0023](0023-separate-generation-workflow.md) replaces that target with independent `generate.yml` dispatch without inputs.
- Supersedes: None. Extends the ingestion operations for [ADR 0008](0008-weekly-sky-map.md).

## Context

The October 11 production workflow succeeded after assessing 100 of 1,193 discovered revisions. It accepted 38 and rejected 62, leaving 1,093 deferred. The production catalog contained no weekly mosaics or ready comparisons when checked on October 12. Completed-week publication correctly waits for every discovered revision in that week to be assessed, so one successful capped batch did not make analysis available.

The user chose automatic catch-up until the backlog is drained. The 100-revision limit, complete discovery, quality thresholds, and upload-before-publication contract must remain intact.

## Decision

After a successful batch makes assessment progress and leaves deferred revisions, dispatch another Sky Pipeline run on the same branch using the repository's `GITHUB_TOKEN`. Stop when no revisions remain deferred, a batch makes no progress, or any step fails. Each run retains the 100-revision cap and starts complete discovery again.

Serialize ingestion across branches targeting Production, preserve active runs, and bound each job to 60 minutes. Save the source cache before dispatching the next run. Expose assessment backlog, completed and blocked weeks, and total ready comparisons in logs and the job summary.

Separate bounded jobs preserve existing resume behavior and do not weaken the completed-week publication rule. GitHub supports `workflow_dispatch` events created by `GITHUB_TOKEN`; the workflow requires Actions write permission.

### Alternatives Considered

Waiting for weekly or manual runs keeps the same processing contract, but makes initial publication depend on repeated intervention or weeks of scheduled work. The user chose automatic continuation instead.

Increasing the per-run source limit would remove the existing bound and increase timeout risk. Publishing partially assessed weeks would misrepresent completeness. Neither is needed to drain the backlog safely.

## Consequences

Catch-up consumes additional runner time and repeats archive discovery. Cache transfers, database compute, and storage usage still need production cost measurement. A drained backlog can yield no ready comparison if every candidate is unsuitable; the summary must distinguish that outcome from pending work.

Failure or cancellation stops continuation; a new manual run resumes from committed assessments. Previous published comparisons remain available. On October 12, [production run 38193182529](https://github.com/dentolos19/tekong/actions/runs/38193182529) published both July 20/July 27 comparisons after automatic continuation. Token permissions, publication, asset availability, and browser blinking passed live checks; full backlog completion and production costs remain unverified.

### Status Notes

Automatic workflow continuation superseded by [0037](0037-remove-actions-image-pipeline.md) on 2026-11-09. Automatic continuation and comparisons at both wavelengths were verified in Production on 2026-10-12. The custom job timeout was superseded by [ADR 0012](0012-workflow-timeouts.md). Preserve the original decision and evidence below as history.

### References

- [Catch-up implementation and checks](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#automatic-ingestion-catch-up).
- [Pipeline operations](https://github.com/dentolos19/skywander/blob/5428c80/src/backend/README.md#automation-and-rollout).
- Retired workflow: `.github/workflows/generate.yml`; [current workflow checks](../../tests/test_workflow.py) guard its removal.
- [Session ownership](0010-session-bound-pipeline-publication.md).
- [GitHub workflow triggering](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow#triggering-a-workflow-from-a-workflow).
