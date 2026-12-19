# 0087. Queue Immutable Scientific Products On Demand

- Status: Accepted
- Date: 2026-11-15
- Supersedes: None. Extends the shared worker pool in [0046](0046-bounded-worker-pool.md).

## Context

Full spectral cutouts, RGB composites, and calibrated differences have different inputs and outputs from the two-band cumulative region timeline. Existing region parameters, cache identities, and published links must remain readable. Scientific products can require many source reads and must not be computed inside a public status or asset request.

## Decision

Use an additive durable product-request table and the existing five-container pool for explicitly requested scientific products. Keep product parameters and processing identity separate from region version 11. An immutable successful request is its result identity; later products reference that committed identity rather than a mutable latest pointer.

Reuse the existing admission origin checks, combined public attempt quotas, development quota exemption, bounded usage ledger, lease supervision, cancellation, and fenced publication. Status and asset reads do not initiate scientific processing. Product assets remain private and are served only through membership in a committed result.

This preserves existing region contracts while sharing the capacity and recovery machinery already required for anonymous public processing. Implementation details and acceptance checks belong in the [specification](../references/specifications.md#on-demand-scientific-products).

### Alternatives Considered

- Adding product-shaped parameters to the existing region queue would make older strict decoders and workers interpret incompatible jobs as timeline requests.
- Processing all bands at deployment or indexing time would reinstate image preprocessing and compute products nobody requested.
- A separate container pool or queue service would duplicate supervision and bypass the user's five-container concurrency limit.
- Synchronous public computation would couple request timeouts and retries to long-running scientific work.

## Consequences

The additive database migration and compatible workers must be released before admitting product jobs. Products compete with ordinary regions for the same bounded compute capacity. Inputs, source identities, masks, and presentation settings must participate in immutable cache identity. Canceling a public job affects all visitors waiting for that job. Cache hits reuse committed results; they do not imply the current archive has been completely indexed.

### Status Notes

Implementation and rollout status are recorded in the specification.

### References

- [Region Work Budgets](0047-region-work-budgets.md).
- [Active Worker Supervision](0049-active-worker-supervision.md).
- [Public Quotas](0043-region-quota-scope-and-reset.md).
- [Worker Operations](../../src/backend/README.md).
