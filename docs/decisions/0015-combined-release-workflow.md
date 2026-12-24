# 0015. Combine deployment and atlas ingestion in one workflow

- Status: Superseded in part by 0023
- Date: 2026-10-17
- Supersedes: Separate workflow orchestration in [0007](0007-automated-sky-catalog.md), [0008](0008-weekly-sky-map.md), and the continuation target in [0011](0011-automatic-pipeline-catch-up.md).

## Context

The user requested merging `pipeline.yml` into `deploy.yml`, with ingestion in a different job. Ingestion must retain its Monday schedule, source cache, capped assessments, safe publication, and automatic continuation. A continuation must not redeploy the Worker. Local service startup must stay out of CI, which uses configured production services.

## Decision

Use one `deploy.yml` workflow with separate `deploy` and `generate` jobs, and remove `pipeline.yml`. Pushes to `main` and normal manual runs deploy, migrate, then ingest. Scheduled runs and manual runs with boolean `pipeline_only=true` skip deployment. Ingestion waits for deployment and runs only when it succeeds or is intentionally skipped, unless the workflow is canceled. Catch-up dispatches the same branch with `pipeline_only=true` after successful processing and cache saving.

Retain the literal `Sky Pipeline` concurrency group so remaining runs of the former workflow share the publication queue. Disable active cancellation and use `queue: max` so a continuation does not replace a pending deployment. Preserve the Production environment, cache keys, 100-revision cap, Actions write permission, and omission of custom timeouts. Cloudflare credentials belong only to the deployment job.

Guard Compose startup and teardown with the existing Justfile `CI` setting. Local migration and test recipes start services through the same Compose recipe used by development and generation. `CI=true` skips Docker and uses configured endpoints.

### Alternatives Considered

- Keeping both workflow files would retain duplicated orchestration and contradict the requested consolidation.
- A single job would not provide the requested job separation. Deploying on every continuation would rebuild unchanged code for each batch.
- Keeping a single pending run would allow catch-up to replace a queued deployment.

## Consequences

Pushes now start ingestion after deployment and migration. Deployments can wait behind active publication. A pipeline failure marks the combined run failed even if deployment already succeeded. The existing deploy-before-migrate order remains, so schema-breaking releases still need a coordinated rollout. Hosted execution must be verified separately from local workflow checks.

### Status Notes

Accepted for CI-safe local services. Combined workflow orchestration is superseded by [ADR 0023](0023-separate-generation-workflow.md). Active-run preservation, concurrency settings, and the `pipeline_only` input are superseded by [ADR 0019](0019-replace-active-workflows.md). The scheduled trigger is superseded by [ADR 0018](0018-event-driven-ingestion.md). Deployment migration ordering is superseded by [ADR 0027](0027-migrate-before-deployment.md).

### References

- [Workflow](../../.github/workflows/deploy.yml), [Justfile](../../Justfile), and [checks](../../tests/test_workflow.py).
- [Release workflow specification](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#deployment-and-generation-workflows).
- [GitHub workflow inputs and concurrency](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax).
