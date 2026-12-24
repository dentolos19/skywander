# 0102. Recover Containers Without Long Concurrency Blocks

- Status: Accepted
- Date: 2026-11-15
- Supersedes: The three-failure cutoff for capacity and rollout failures in [0049](0049-active-worker-supervision.md). Healthy queue supervision and scientific limits remain unchanged.

## Context

Production telemetry shows container-capacity exceptions escaping observation-index cron calls. The reported failures also include Durable Object concurrency-block timeouts. Index startup could wait for up to 120 seconds inside a block that Cloudflare limits to 30 seconds. Container shutdown also occurred inside application concurrency blocks. Failed startup or interrupted claims must not strand indexing or discard queued scientific work.

## Decision

Serialize application lifecycle changes with an instance-local promise chain, keeping slow startup and shutdown outside application `blockConcurrencyWhile` calls. Persist an expiring index claim and arm its recovery alarm before startup. Coalesce concurrent index calls; failed startup releases the claim for the next cron, while interrupted claims expire within 15 minutes.

Treat recognized capacity and runtime-restart errors as bounded deferrals: region alarms back off for at most 15 minutes, then require explicit retry of the saved request. Preserve the three-consecutive-failure cutoff for other startup or health failures, token fencing, database leases, scientific attempt limits, and public quotas. Valid health reporting busy work remains supervised during queue-database outages. Return sanitized, actionable service errors with retry guidance, while retaining meaningful operator warnings and terminal errors.

See the [execution specification](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/on-demand-spherex-plan.md#background-execution-and-recovery) and [recovery operations](../guides/backend-operations.md#container-failure-recovery).

### Alternatives Considered

Increasing container capacity alone does not fix long concurrency blocks or interrupted claims, and cannot guarantee platform capacity during rollouts. Immediate repeated starts amplify overload. Indefinite retries hide persistent failures and consume resources without a recovery boundary.

## Consequences

Queued rows, published imagery, and indexing checkpoints remain intact during temporary runtime failures. The in-memory serializer resets with the Durable Object; durable tokens, alarms, and claim expiry provide recovery across restarts. Capacity can still be exhausted, and persistent failures require operator intervention. No migration or quota increase is needed. The existing capacity and instance-name cutover in [0101](0101-eight-region-slots-in-ten-container-pool.md) remains a separate rollout requirement.

### Status Notes

Deployed on November 15, 2026 in [run 43731791942](https://github.com/dentolos19/tekong/actions/runs/43731791942). See the [rollout record](../guides/deployment.md); production fault injection was not performed.

### References

- [Container Supervisor](../../src/lib/atlas/worker.ts).
- [Recovery Tests](../../tests/worker.test.ts).
- [Cloudflare Durable Object State](https://developers.cloudflare.com/durable-objects/api/state/#blockconcurrencywhile).
