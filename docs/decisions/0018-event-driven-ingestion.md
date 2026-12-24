# 0018. Run atlas ingestion on releases and manual requests

- Status: Superseded by 0037
- Date: 2026-10-17
- Amendment: Relevant generation defaults are superseded by [the November 3 decision](0031-resumable-discovery.md); original rationale remains below.
- Supersedes: The scheduled trigger retained by [0015](0015-combined-release-workflow.md). Separate jobs, safe publication, and catch-up remain.

## Context

The user requested removing the workflow schedule and always including ingestion, with caching to speed subsequent runs. The combined workflow already ingests after releases and supports pipeline-only catch-up. Concurrent working-tree edits renamed it Cloudflare Deployment, changed its concurrency group to the workflow name, and removed the custom pending queue; those edits are preserved. Source cutouts already have a verified, bounded cache and the database skips assessed revisions.

## Decision

Remove the Monday trigger. Every push to `main` and manual workflow dispatch includes the ingestion job after successful or intentionally skipped deployment. Keep pipeline-only dispatches for manual processing and automatic catch-up. Deployment failure or cancellation still blocks ingestion.

Reuse the existing 2 GiB source cache and uv dependency cache. Add Bun download caching to both jobs using OS, architecture, and the lockfile hash, with a restore prefix for reusable packages. Always install locked dependencies and run their hooks. Preserve source snapshot saving after processing failure and before catch-up. Discovery still runs every time to find late releases.

### Alternatives Considered

Keeping the weekly trigger would contradict the request. An endless ingestion loop would repeat discovery after the backlog is drained; event-driven runs and existing catch-up cover the requested workflow without continuous polling.

## Consequences

Archive updates appear after the next push or manual run, rather than on a timer. Warm caches can reduce downloads, but cache misses remain valid and GitHub retention may evict entries. Hosted timing and cache effectiveness require a workflow run; local configuration and cache tests do not measure production speed.

### Status Notes

Ingestion workflow triggers and dispatch superseded by [0037](0037-remove-actions-image-pipeline.md) on 2026-11-09. Original decision retained below.

### References

- [Workflow specification](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#deployment-and-generation-workflows).
- [Pipeline cache operations](../../src/backend/README.md#atlas-products).
- [Workflow tests](../../tests/test_workflow.py) and [source cache tests](../../tests/test_cache.py).
- [GitHub cache action examples](https://github.com/actions/cache/blob/main/examples.md#bun).
