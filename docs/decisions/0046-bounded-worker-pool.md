# 0046. Supervise a Bounded Region Worker Pool

- Status: Accepted
- Date: 2026-11-09
- Supervision amendment: [0049](0049-active-worker-supervision.md) removes the fixed queue-lifetime cutoff while retaining the five-slot and idle-stop boundaries.
- Supersedes: The singleton worker limit in [0038](0038-cloudflare-region-worker.md); the Container, durable request, and private publication boundaries remain.
- Amendment: Capacity and naming amendment (2026-11-15; deployed in [run 43731791942](https://github.com/dentolos19/tekong/actions/runs/43731791942)): [0101](0101-eight-region-slots-in-ten-container-pool.md) replaces the capacity and naming portions below with eight `region-0` through `region-7` slots and a ten-container application limit, including separate `index` and `spectrum` instances. Original counts and names below remain historical; queue and scientific contracts remain.

## Context

One container serializes independent region requests, making a visitor wait even when processing capacity is available. The user requested separate containers for concurrent regions with a maximum of five running at once. Requests already have durable Postgres state and lease-fenced publication.

## Decision

Use a fixed pool of five Durable Object identities and permit at most five Cloudflare Containers. Preserve the existing `atlas-regions` identity and add `atlas-regions-1` through `atlas-regions-4`. The pool starts capacity on demand, bounded by outstanding work and the five-slot limit. Each container processes one request at a time; additional requests remain in the existing Postgres queue until a slot is available.

Reuse the existing atomic `SKIP LOCKED` claims, request leases, and fenced publication. A free slot may claim the next eligible job; no new queue infrastructure or database migration is needed. A healthy job leased by another worker does not keep an idle container awake. Idle containers stop immediately; a bounded lease-expiry alarm can still recover interrupted work, and the two-minute inactivity timeout remains a fallback.

### Alternatives Considered

Keeping a singleton preserves serial processing and leaves separate regions waiting behind a long request. Unbounded per-request containers would make concurrent resource use less predictable. A separate queue service would add infrastructure without replacing the durable queue and fencing already required for correct publication.

## Consequences

Independent requests can progress concurrently up to the pool limit, but concurrent compute, network traffic, and database connections may increase cost. Excess work waits rather than creating an unlimited number of containers. Existing request budgets, retry accounting, cancellation, private storage, and development-only certificate rules continue to apply. Production capacity, cost, and rollout remain unverified.

### Status Notes

Implemented locally; production rollout pending.

### References

- [Region Processing Specification](../references/specifications.md#on-demand-spherex-regions).
- [Implementation Plan](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/on-demand-spherex-plan.md#background-execution-and-recovery).
- [Worker Operations](../../src/backend/README.md#on-demand-worker).
- [Cloudflare Container Lifecycle](https://developers.cloudflare.com/containers/concepts/architecture/).
