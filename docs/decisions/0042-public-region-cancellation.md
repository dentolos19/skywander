# 0042. Cancel Shared Region Processing

- Status: Accepted
- Date: 2026-11-09
- Supersedes: None. Amends the public Regions directory in [0040](0040-public-region-directory.md).

## Context

Region work is shared by anonymous visitors and can run for several minutes. A visitor needs to stop an unwanted request and later find failed or canceled work. The application has no account or ownership model, and a refresh may already have a usable published generation.

## Decision

Allow a same-origin anonymous visitor to cancel an active shared request from Regions or its selected Analysis panel. Atomically mark it canceled and revoke its processing lease; repeated cancellation and cancellation of a terminal request leave the terminal result unchanged. Preserve its inventory, usage counts, attempt count, and last published generation. Offer eligible canceled requests the existing bounded retry path, using the retained inventory and budgets.

Show failed, limited, and canceled requests in a bounded public Failed / Canceled directory section. Keep private data and raw internal errors out of this response. The processing parent notices lease revocation and stops its child; cancellation prevents a stale child from committing a generation.

### Alternatives Considered

Owner-only cancellation would require a user identity or ownership mechanism that the public app does not have. Hiding failed or canceled jobs would make shared work difficult to recover. Deleting requests or outputs on cancellation would discard resumable work and potentially a usable cached generation.

## Consequences

Any visitor can stop shared active work, so the interface must say that cancellation affects everyone. A cancel request does not remove published imagery. Work may continue briefly while the worker detects revocation and terminates its child; partial unreferenced uploads can remain. Retry remains subject to the attempt and resource limits.

### Status Notes

Implemented locally; production rollout pending.

### References

- [Region Cancellation Contract](../references/specifications.md#on-demand-spherex-regions).
- [Viewer Controls](../guides/development.md).
- [Public Region Directory](0040-public-region-directory.md).
