# 0012: Omit custom workflow timeouts

Status: Accepted. Requested on 2026-10-17; hosted execution is unverified.
Date: 2026-10-17
Supersedes: The custom job timeout in [ADR 0011](0011-automatic-pipeline-catch-up.md).

## Context

ADR 0011 set a 60-minute ingestion job timeout. The user requested removing custom timeouts from all project workflows.

## Decision

Omit custom job and step timeouts. Keep the 100-revision batch cap, serialized publication, and existing catch-up conditions.

## Alternatives considered

Retaining the 60-minute limit would contradict the requested workflow configuration.

## Consequences

The job can run beyond its former custom limit, consuming more runner time. Platform limits still apply. This change does not verify hosted completion or costs.

## References

- [Deployment](../../.github/workflows/deploy.yml). The generation workflow was removed by [0037](0037-remove-actions-image-pipeline.md).
- [Catch-up specification](../specs.md#automatic-ingestion-catch-up).
- [Workflow tests](../../tests/test_workflow.py).
