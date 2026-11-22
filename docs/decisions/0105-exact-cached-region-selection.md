# 0105. Select Exact Cached Regions Before Processing

- Status: Accepted
- Date: 2026-11-16
- Supersedes: None. Extends the request deduplication and published-region reuse in [0040](0040-public-region-directory.md).

## Context

Region submission already deduplicates request identities before quota checks. The user requested visibly reusing and selecting an exact cached result when loading a region. Live availability can fail while a committed result remains readable, and a previous refresh can fail or remain active without invalidating published imagery.

## Decision

Look up published imagery using the same canonical full request identity used by admission: coordinates, width, dates, wavelength, collections, pixel scale, and current processing version. Require a committed generation owned by the request and matching owned snapshots. Opening a match selects that saved request without a submission, quota event, wake, refresh, or processing action. A prior committed result remains eligible while its refresh is active or failed.

Expose the match through a read-only endpoint and show Open Cached Region in the loading form. Key and cancel lookups by the complete draft so stale replies cannot select a different field. Preserve selected dates across availability failures so an exact match can still be opened. When no match is found, preserve the existing availability gate and atomic server deduplication before admitting new work. See the [specification](../references/specifications.md#processing-quotas-and-exact-cache-reuse).

### Alternatives Considered

Reusing a nearby field, a different date range, or an incompatible processing version would silently change the requested analysis. Requiring a live archive response before opening published imagery makes valid cached results depend on an unrelated service. Relying solely on the existing POST deduplication obscures reuse and can trigger wake accounting for a refresh that already has readable imagery.

## Consequences

Exact cached loads remain usable when quotas are exhausted or live discovery is unavailable. Similar fields and incompatible versions continue to require a distinct request. An additional bounded metadata read is made while editing valid settings. Existing refresh jobs continue independently; opening their prior result does not cancel them. No database migration or scientific-version change is required.

### Status Notes

Implemented locally on November 16, 2026; deployment pending.

### References

- [Region Match API](../../src/routes/api/sky/region-match.ts).
- [Region Form](../../src/components/atlas-regions.tsx).
- [Cache Reuse Tests](../../tests/region-match.test.ts).
