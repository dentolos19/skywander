# 0098. Use Gaia Partner Failover

- Status: Accepted
- Date: 2026-11-15
- Extends: [0075](0075-catalog-overlay-proxy.md).

## Context

ESA's TAP endpoint timed out in production and from the development machine. ARI Heidelberg's Gaia DR3 TAP service answered the same bounded ADQL query with the required columns.

## Decision

Try the ESA endpoint for at most eight seconds, then the fixed ARI Heidelberg partner endpoint for at most seventeen seconds if fetching, parsing, or validation fails. Use the identical DR3 table, cone, row and byte limits, and result validation. The mirror omits the slow remote magnitude sort and the bounded returned subset is sorted locally; truncated results do not claim to contain the globally brightest sources. Accept both boolean and numeric duplication flags. A valid empty result does not trigger failover. Both failures remain an explicit unavailable response; no synthetic or stale sources are substituted.

### Alternatives Considered

Retrying only ESA preserves one dependency but reproduces the outage. A separate cached catalog or provider-specific table would add a synchronization and provenance burden. Arbitrary user-supplied mirrors would expand the network boundary unnecessarily.

## Consequences

Reference overlays tolerate one provider outage within the existing overall timeout. Both providers can still fail. Gaia remains an ESA catalog, with the partner acting as a delivery mirror; reference positions are not propagated to SPHEREx exposure epochs.

### Status Notes

Deployed to production on November 15, 2026.

### References

- [ARI Gaia TAP Service](https://gaia.ari.uni-heidelberg.de/).
- [Production Reliability Specification](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#production-reliability-corrections).
