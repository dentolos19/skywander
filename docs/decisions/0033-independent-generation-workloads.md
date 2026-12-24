# 0033. Preserve generation and resume independent workloads

- Status: Superseded by 0037
- Date: 2026-11-03
- Related Decisions: [0035](0035-on-demand-spherex-regions.md) defines requested regions; [0036](0036-on-demand-python-jobs.md) was rejected; [0038](0038-cloudflare-region-worker.md) selects Cloudflare Containers.
- Supersedes: Generation cancellation and all-push triggers in [0019](0019-replace-active-workflows.md), [0018](0018-event-driven-ingestion.md), and workload dispatch in [0023](0023-separate-generation-workflow.md). Deployment behavior remains unchanged.

## Context

An app-only push can interrupt long-running generation and prevent saving its cutout cache. One moving-object failure also stopped otherwise successful atlas catch-up.

## Decision

Filter generation pushes to pipeline/schema/migration/dependency/Justfile/workflow changes. Preserve active runs. Run atlas and moving workloads as independent matrix jobs with fail-fast disabled, up to three command attempts with bounded backoff, and per-workload catch-up dispatch. Manual input `workload` selects all, atlas, or moving. Keep manual refresh without a schedule. Weekly rebuilds are an explicit `--weekly` maintenance operation; retain their existing assets and APIs.

### Alternatives Considered

One combined failure status retains the unrelated failure dependency. A new queue service adds infrastructure while Postgres already holds resumable work state.

## Consequences

App-only pushes no longer refresh archive data; invoke generation manually when needed. A failed workload remains failed after bounded retries and requires a subsequent invocation. The default pending queue can coalesce refresh requests. Matrix attempts have distinct source-cache snapshot keys. Production still needs schema-compatible releases.

### Status Notes

GitHub generation execution superseded by [0037](0037-remove-actions-image-pipeline.md) on 2026-11-09. Retained Python processing remains reusable; original workflow decision below is history.

### References

- Historical entry point `scripts/run.py` was retired by [0044](0044-retire-preprocessing-paths.md); see [operations](https://github.com/dentolos19/skywander/blob/5428c80/src/backend/README.md#resumable-generation). Retired workflow: `.github/workflows/generate.yml`.
