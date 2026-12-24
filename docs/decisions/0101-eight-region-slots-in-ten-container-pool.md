# 0101. Keep Eight Processing Slots Within Ten Containers

- Status: Accepted
- Date: 2026-11-15
- Supersedes: The five-slot capacity and instance names in [0046](0046-bounded-worker-pool.md), and the shared five-container capacity in [0074](0074-on-demand-spectrum-in-container-server.md). Their queue, lifecycle, and spectrum-processing decisions remain.

## Context

Region and scientific-product jobs share reusable Container slots. Indexing and spectrum measurements use separate named instances on the same Container application. The user requested a total concurrency limit of ten, then specified that only eight slots should be usable for region processing. The user also requested `region-<index>` names.

## Decision

Limit region/product work to eight stable identities, `region-0` through `region-7`, and configure the Container application for ten simultaneously running instances. Keep `index` and `spectrum` as separate identities, leaving room for both alongside all eight processing slots. Retain the existing durable queue, lease fencing, startup fallback, idle shutdown, and two simultaneous spectrum reads per spectrum instance.

This allocation increases processing capacity without allowing the region queue to consume the positions needed by indexing and spectra. See the [execution specification](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/on-demand-spherex-plan.md#background-execution-and-recovery) for implementation and acceptance behavior.

### Alternatives Considered

Ten region slots would allow region work to consume the full application limit, leaving no position for indexing or spectra. Keeping the previous five-slot pool would not provide the eight region slots requested by the user.

## Consequences

Up to eight independent region/product jobs can run concurrently, subject to available platform resources. The total application limit is ten, not ten region workers plus auxiliary instances. Higher concurrency can increase compute, source-transfer, and database load; hosted performance and costs are not established by this source change. No schema migration or new credentials are required.

Names identify Durable Objects. Drain queued and active work, retire legacy supervisor watches, and stop legacy instances before activating the new names; retain database jobs and cached products. Old dashboard entries are not renamed automatically. See [cutover operations](../guides/development.md).

### Status Notes

Deployed in [run 43731791942](https://github.com/dentolos19/tekong/actions/runs/43731791942); production naming handover observed on November 15, 2026. See the [rollout record](../guides/deployment.md).

### References

- [Worker Pool](https://github.com/dentolos19/skywander/blob/5428c80/src/lib/atlas/worker-pool.ts).
- [Container Configuration](../../cloudflare.config.ts).
- [Instance Routing](../../src/lib/atlas/worker.ts).
- [Worker Operations](../../src/backend/README.md#on-demand-spectrum).
