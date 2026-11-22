# 0075. Proxy Gaia and AllWISE Catalog Overlays Through the Worker

- Status: Accepted
- Date: 2026-11-14

## Context

The challenge suggests overlaying data from other telescopes such as Gaia and WISE, so a viewer can tell whether something in a SPHEREx image is a known star, a blend or an artifact. Both catalogs live at external services: Gaia DR3 at ESA's Gaia TAP service (`gea.esac.esa.int`) and AllWISE at IRSA (`irsa.ipac.caltech.edu`). This adds two external dependencies and a new public route, so it changes the system boundary.

Evidence, November 14, 2026, from a developer machine: requests to the Gaia TAP sync endpoint and IRSA Gator with an `Origin` header returned HTTP 200 with no `Access-Control-Allow-Origin` header, so a browser cannot read them directly; [ADR 0064](0064-pre-submit-photo-count-and-time-range.md) found the same for IRSA TAP. The same AllWISE cone query took 45 to 75 seconds through IRSA's general TAP service and about 3 seconds through Gator. CDS TAPVizieR, which also serves AllWISE, did not answer (connection failed after about 21 seconds).

## Decision

Add `GET /api/sky/overlay?catalog=gaia|wise&ra=&dec=&radius=` to the Worker. It validates the input, queries Gaia TAP (ADQL) or Gator (cone search) server-side from fixed URLs, and returns at most 600 of the brightest sources with a `truncated` flag. Bound upstream bodies to 4 MiB and reject malformed or oversized responses and invalid source rows before caching; cache outages bypass cache storage instead of preventing a valid response. The radius must be 0.005 to 0.75 degrees; WISE uses a W1 magnitude limit of 15, 13.5 or 12 as the radius grows. Answers are cached for one day in the default edge cache under the route's own versioned `overlay.cache.invalid/v3/` key, outside the shared `images` cache of [ADR 0072](0072-shared-image-cache.md). The browser draws the sources as Aladin catalog layers for views up to 1.5 degrees wide.

Markers show contamination flags: Gaia RUWE above 1.4 or a duplicated source, and AllWISE `cc_flags` per band, the extended-source flag and blends. Flagged sources are drawn as red crosses. A Worker proxy is the smallest change that gets past the missing CORS headers: it needs no container, queue or storage, and the edge cache absorbs repeat views of the same field.

### Alternatives Considered

- Query the catalogs from the browser: no server work, but blocked by the missing CORS headers.
- Use IRSA TAP for AllWISE: one protocol for both catalogs, but 45 to 75 seconds per query is too slow for panning.
- Use CDS TAPVizieR for AllWISE: one service for many catalogs, but it was unreachable when tested.
- Run the queries in the worker container: Python tooling is available there, but a container start for a JSON proxy wastes one of the five pool instances and adds latency.

## Consequences

The overlay depends on two external services it does not control; when one fails, the route returns an error and the other layer still works. The route is public and has no per-visitor budget, bounded only by validation, the 600-source cap, the radius limit and the one-day cache. Cached answers can be up to a day old, which is fine for static catalogs. Truncation drops fainter sources in crowded fields, and the WISE magnitude limit hides faint sources in wide views. The flags are hints from each catalog, not a verdict on a SPHEREx pixel. Preview behaviour and upstream rate limits have not been checked.

### Status Notes

For the local app during the authorized branch integration on November 14, 2026. Historical feature-branch checks are recorded in the specification; the integrated app is not deployed to production.

### References

- [Specification: Catalog Overlays and Contamination Flags](../references/specifications.md#catalog-overlays-and-contamination-flags)
- [Standards: catalog overlay contract](../references/standards.md#integrated-comparison-and-exposure-contracts)
- [ADR 0064: pre-submit photo count](0064-pre-submit-photo-count-and-time-range.md)
- [ADR 0072: shared image cache](0072-shared-image-cache.md)
- Code: `src/lib/sky/overlays.ts`, `src/lib/sky/overlays.server.ts`, `src/routes/api/sky/overlay.ts`, `src/components/use-sky-overlays.ts`, `src/components/sky-layers.tsx`; tests `tests/overlays.test.ts`
- [Gaia TAP](https://gea.esac.esa.int/archive/), [IRSA Gator](https://irsa.ipac.caltech.edu/applications/Gator/)
