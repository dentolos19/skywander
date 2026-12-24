# 0036. Drain On-Demand Python Jobs Through GitHub Actions

- Status: Rejected
- Date: 2026-11-09
- Supersedes: None. This proposal would have replaced fixed-workload dispatch for user-requested regions; [0037](0037-remove-actions-image-pipeline.md) records the subsequent removal of the workflow policy in [0033](0033-independent-generation-workloads.md).

## Context

FITS calibration/reprojection requires the existing Python astronomy runtime, while the web application runs on Cloudflare Workers. There is no deployed Python request service. The user accepts multi-minute background loading. GitHub Actions already provides the locked processing environment, but pending dispatches can coalesce and a public endpoint introduces cost and recovery obligations.

## Decision

Propose a dedicated dispatch-only workflow that drains durable Postgres region requests. The Worker commits validated, quota-bounded work before waking a fixed workflow/ref with a server-side repository-scoped credential. Workflow dispatch is a wake signal, never the only job record.

Use atomic claims, expiring leases, independent heartbeats, and fenced publication. One surviving run drains accepted work even when pending GitHub runs are replaced. Duplicate dispatches are harmless. Expose explicit retry/wake for dispatch failures and expired leases. Preserve upload-before-publication, existing scientific locks, and the last good cache. Use application-level budgets while retaining [0012](0012-workflow-timeouts.md)'s omission of custom workflow timeouts.

### Alternatives Considered

A dedicated Python container worker can improve startup predictability and run near NASA's source bucket, but adds deployment and operating work before demand is known. Processing inside the HTTP Worker does not fit the current Python stack or resource/lifetime constraints. One workflow per request ID without a durable drainer can strand jobs when pending runs coalesce. A separate broker/watchdog adds infrastructure; explicit recovery is acceptable only when its unattended-recovery limitation is visible.

## Consequences

This reuses the current runtime but does not promise immediate service or background recovery without a future wake. Repository dispatch credentials, queue/accounting state, stage reporting, public mutation controls, and measured workload budgets are prerequisites. A runner crash can leave work waiting until a new request, explicit retry, or operator wake. Revisit execution when startup/throughput or recovery requirements exceed this prototype model.

### Status Notes

Rejected on 2026-11-09 when the user requested complete removal of GitHub Actions-based image processing. No GitHub runner or dispatch credentials were provisioned for this proposal. [ADR 0037](0037-remove-actions-image-pipeline.md) records the removal; [0038](0038-cloudflare-region-worker.md) selects Cloudflare Containers for the replacement.

### References

- [Execution, Limits, and Recovery Specification](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/on-demand-spherex-plan.md#background-execution-and-recovery).
- [GitHub Workflow Dispatch](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event).
- [GitHub Concurrency](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency).
- [Cloudflare Worker Limits](https://developers.cloudflare.com/workers/platform/limits/).
