# 0040. Share Active and Cached Regions Publicly

- Status: Accepted
- Date: 2026-11-09
- Amendments: [0042](0042-public-region-cancellation.md) adds public cancellation and Failed / Canceled requests. [0043](0043-region-quota-scope-and-reset.md) scopes rolling quotas to production and adds quota-reset information.
- Supersedes: Cached-region selection within Layers and the empty timeline prompt in [0039](0039-on-demand-only-viewer.md). Extends the public region catalog from [0035](0035-on-demand-spherex-regions.md).

## Context

The user confirmed that Space Tekong is a public app without accounts and asked to show shared background work alongside cached imagery. The Layers list mixed navigation with map visibility, and the empty timeline offered no useful date interaction.

## Decision

Expose sanitized active region requests through the existing public region directory. Put Processing and Cached sections in a Regions panel beside Analysis. Keep Layers → Cached Regions solely for highlighting published requested footprints. Load directory metadata in analysis mode independently of panel visibility, and show the timeline only when the selected request has published snapshots.

This reuses durable request state and committed generations without introducing accounts, another job store, or imagery preloading. A refreshing request remains cached while its current attempt is processing.

### Alternatives Considered

Keeping the list inside Layers does not provide the requested separate navigation panel. Showing only the current visitor's request hides work that other visitors can reuse in this public app.

## Consequences

Sky coordinates, scientific request parameters, stages, and counts are shared public information. Client quota digests, leases, private storage keys, raw inventories, and internal errors remain private. Reads do not start work; anonymous request budgets remain enforced. Highlighted footprints describe requested geometry rather than measured valid-pixel coverage. Directory polling adds bounded metadata traffic while analysis mode is active.

### Status Notes

Implemented locally; production rollout pending.

### References

- [Region Specifications](../references/specifications.md#on-demand-spherex-regions).
- [Viewer Usage](../guides/development.md).
- [HTTP Contracts](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/on-demand-spherex-plan.md#http-contracts).
