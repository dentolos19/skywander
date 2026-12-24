# 0049. Supervise Pending Region Work

- Status: Accepted
- Date: 2026-11-09
- Partially Superseded: [0102](0102-bounded-container-recovery.md) replaces the three-failure cutoff for recognized capacity and runtime-restart failures with a bounded backoff window. Other failure limits and healthy supervision remain.
- Supersedes: The fixed supervision horizon described with [0038](0038-cloudflare-region-worker.md) and [0046](0046-bounded-worker-pool.md). Their execution, queue, and publication boundaries remain.

## Context

The worker supervisor previously stopped scheduling alarms two hours after its last wake, even when the container was healthy and processing or queued requests remained. Multiple bounded region attempts can outlast that window, especially when only part of the pool starts. Ending supervision then permits the inactivity timeout to stop useful work and leaves no alarm to recover its lease.

## Decision

Continue token-fenced, 30-second supervision while the slot is busy or claimable work remains. Bound each request with its existing source, transfer, elapsed-time, and claim limits rather than bounding the combined lifetime of a healthy queue. Stop idle containers immediately and retain the bounded lease-expiry recovery alarm and three-consecutive-failure cutoff.

### Alternatives Considered

Increasing the fixed horizon merely moves the same queue-length failure. Ending a watch and requiring a visitor to wake it again contradicts background queue draining. Keeping containers alive after their queue drains would waste resources; the existing idle checks provide the stopping condition.

## Consequences

Healthy queued work can continue beyond two hours without another visitor mutation. Sustained demand can keep the pool active longer, still bounded by five containers, production admission quotas, and per-request budgets. Repeated startup or health failures may still require explicit retry. Old scheduled payloads containing a deadline remain harmless; stale watch tokens remain invalid. Production recovery and operating cost remain unverified.

### Status Notes

Implemented locally; production rollout pending.

### References

- [Worker Recovery Specification](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#data-pipeline).
- [Worker Operations](../../src/backend/README.md#on-demand-worker).
- [Cloudflare Container Class](https://developers.cloudflare.com/containers/api/container-class/).
