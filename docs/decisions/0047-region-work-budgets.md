# 0047. Size Region Budgets for Supported Fields

- Status: Accepted
- Date: 2026-11-09
- Supersedes: The initial work-budget values in [0038](0038-cloudflare-region-worker.md). Refines limited-request recovery without changing [0043](0043-region-quota-scope-and-reset.md) or the five-slot pool in [0046](0046-bounded-worker-pool.md).

## Context

The form accepts fields up to 1° and date ranges up to 31 days, but the initial work bounds rejected useful requests. Local durable evidence shows a 1° request stopping after 14 of 16 sources with 535,910,174 bytes read and 164,099,520 bytes uploaded. A 0.3° request spanning July 20–August 2 has more than 100 matching deep-field source revisions and exceeded the discovery cap. Limited requests also lacked Retry and Refresh controls in Analysis.

## Decision

Increase the bounded allowance to 1,000 distinct source revisions, 8 GiB read, 2 GiB uploaded across retries, and 30 minutes per attempt. Continue processing sources sequentially with the existing bounded caches, three-claim limit, lease fencing, complete-inventory publication, production rolling quotas, and maximum of five concurrent containers.

Allow limited requests through the existing Retry path and expose both Retry and Refresh in Analysis. Retry retains its frozen inventory, usage, attempts, and previous published generation. Refresh remains an explicit fresh discovery and allowance reset. Budget changes do not change scientific processing identity or invalidate cached imagery, and old limited jobs require an explicit recovery action.

### Alternatives Considered

Keeping the initial limits rejects fields the app offers to users. Removing all bounds would leave public work unbounded. Wavelength-specific cutouts could reduce transfer, but would change cutout-cache semantics and require separate scientific-equivalence work; this change retains the current acquisition and calibration path.

## Consequences

Larger requests have room to complete and limited requests have a recovery path. Worst-case transfer, cache writes, and compute per request increase. These bounds are not a guarantee that every allowed geometry/date combination finishes, and repeating a retry at an unchanged exhausted limit can stop again. Production throughput, resource use, and rollout remain unverified.

### Status Notes

Implemented locally; production rollout pending.

### References

- [Region Specifications](../references/specifications.md#on-demand-spherex-regions).
- [Worker Operations](../../src/backend/README.md#on-demand-worker).
- [Implementation Plan](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/on-demand-spherex-plan.md#public-work-limits).
