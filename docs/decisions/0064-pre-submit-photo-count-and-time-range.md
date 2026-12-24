# 0064. Show a Photo Count and Measured Time Range Before Loading a Region

- Status: Accepted
- Date: 2026-11-10
- November 10, 2026 correction: the IRSA call is bounded to 30 seconds, not 15, because measured count queries took 4–24 seconds.
- Coverage amendment: [0077](0077-coverage-aware-region-selection.md) replaces the form's count-only lookup with available dates and supported wavelengths; the existing count API mode remains.
- Supersedes: The "no finish-time estimates" clause in [the on-demand plan](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/on-demand-spherex-plan.md) visitor flow, step 3. Counts during processing remain as specified. Builds on [ADR 0035](0035-on-demand-spherex-regions.md) and [ADR 0047](0047-region-work-budgets.md).

## Context

Visitors submit a region without knowing whether SPHEREx photographed it, how much data matches, or how long processing will take. An empty request still uses shared production quota: 10 attempts per day globally and 3 per visitor per hour. A large request can take a quarter of an hour. The on-demand plan rejected finish-time estimates as invented precision.

Local measurements on November 10, 2026 ([run record](../guides/development.md)):

- An IRSA TAP count of detector-1 footprints intersecting the region over the requested days matched the worker's discovered source count exactly in all seven runs (19–78 photos).
- Total processing time was 5.7–11.2 seconds per discovered photo, from 114 seconds (0.1°, 1 day) to 877 seconds (1.0°, 7 days). The time per photo grows with width, because a wider field accepts more photos.
- IRSA TAP sends no CORS headers, so a browser cannot query it directly.

## Decision

Before a visitor loads an uncached region, show how many SPHEREx photos match and a time range derived from that count.

- A small app route proxies one IRSA TAP `COUNT(*)` query. The query covers detector-1 footprints in `spherex_qr3` and `spherex_qr3_deep` that intersect the region's enclosing circle within the requested UTC days. It downloads no FITS, starts no job, and uses no processing quota. Cache responses briefly and bound the request time.
- Show the time as a range, never a single number: low = count × 6 s, high = count × 12 s + 60 s, rounded to whole minutes. Every measured run fell inside this band.
- A count of zero says that SPHEREx has no public photos there for those dates and suggests changing the dates. It does not submit the request.
- Exact cache hits skip the estimate, because they open immediately.
- While a job runs, keep the existing stage and count display. If processing passes the top of the range, say that it is taking longer than usual, and do not adjust the estimate.

A measured range keeps the plan's intent, which was to avoid invented precision, while letting visitors avoid empty or unexpectedly long requests.

### Alternatives Considered

- **No estimate (the current plan):** honest, but visitors spend shared quota blindly and cannot judge whether a request is worth waiting for.
- **Query IRSA from the browser:** free for us, but blocked by the missing CORS headers.
- **Run SIA discovery in the worker before accepting the request:** exact, but it costs a container start and an attempt for every check.
- **A single-number estimate:** easy to read, but the measured spread (−25% to +30% around the fitted time) makes one number misleading.

## Consequences

- Visitors can see that a region is empty before using quota, and can shorten dates or reduce the width when the range is long.
- Each check adds one small proxied IRSA request. IRSA being slow or unavailable must not block submission: show "photo count unavailable" and allow loading.
- The coefficients come from one home network with a cold cache and one sample per configuration. Confirm them against production runs after deployment and update them in the specification when they diverge.
- The count reflects IRSA's index at the time of the check. New releases can raise it, and quality rejection can leave fewer usable photos than counted.

### Status Notes

Verified locally on November 10, 2026 and included in the November 13 [production deployment](../guides/deployment.md).

### References

- [On-demand plan](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/on-demand-spherex-plan.md), [ADR 0035](0035-on-demand-spherex-regions.md), [ADR 0047](0047-region-work-budgets.md).
- [Region guidance specification](../references/specifications.md#region-request-guidance).
- [IRSA TAP](https://irsa.ipac.caltech.edu/docs/program_interface/TAP.html).
