# 0074. Read On-Demand Spectra Through the Container Web Server

- Status: Accepted
- Date: 2026-11-14
- Spectrum scope amendment, 2026-11-15: [0086](0086-position-spectra-and-time-exploration.md) extends discovery to DR1 and QR3 and adds explicit position/time exploration. The original QR3 measurements below remain historical evidence.
- Partially Superseded: [0082](0082-s3-observation-index.md) replaces the live IRSA discovery/availability provider with a Neon index of public S3 metadata. The original rationale and remaining contracts are preserved below.
- Amendment: Capacity and naming amendment (2026-11-15; deployed in [run 43731791942](https://github.com/dentolos19/tekong/actions/runs/43731791942)): [0101](0101-eight-region-slots-in-ten-container-pool.md) replaces the capacity and naming portions below with eight `region-0` through `region-7` slots and a ten-container application limit, including separate `index` and `spectrum` instances. Original counts and names below remain historical; queue and scientific contracts remain.

## Context

The challenge suggests, as optional "extra kudos", that the tool generate spectra on the fly. A SPHEREx exposure shows each position at only one wavelength, so the spectrum of one position needs that position measured in every exposure that covers it, from several detectors and dates. The viewer's region pipeline processes a bounded region per request through a Postgres queue, with daily snapshots, a 10 builds/day quota and an 8 GiB input budget. A spectrum has a different shape: one point, up to about 120 exposures, a small cutout from each, answered in one to three minutes without producing durable assets.

Measured evidence (November 14, 2026, R Draconis field, QR3 exposures from July 6 to 16): 46 of 46 exposures covering a star were fitted, and the container image answered in about 61 seconds on a developer laptop. Cutouts are 21 x 21 pixel windows read with anonymous range requests from NASA's public S3 files, using the existing SIA discovery.

## Decision

Add a synchronous `GET /spectrum` to the worker container's existing web server (`worker.py`, which already answers `/health` and `/wake`) and call it from a Worker route through the container's Durable Object. Results are cached at the edge by rounded position and date range. Spectra use their own Durable Object instance (`atlas-spectrum`), separate from the region slots. The container reports a measurement `engine` version in every reply and the Worker refuses and does not cache replies from any other version, because Preview showed a running container can keep serving an older image after a new one is deployed. The container cap of five still applies, so a spectrum can be refused while five region workers are running. A container serves at most two spectra at once and answers 429 when busy, and the request span is limited to 125 days. Reject inventories exceeding 120 exposures rather than silently clipping their counts. Development uses this same route unless an explicit local spectrum-server port opts into the standalone fallback.

This reuses the Python astronomy stack (astropy WCS/SIP, spectral WCS, FITS sections, PSF tables), the same discovery code and the same network egress as region processing, with no new queue, table or storage. Nothing is written to Postgres or the bucket. The measurement is PSF-fitting photometry with variance weighting and quality-flag masking, and error bars that include a 5% allowance measured on five steady stars; exposures whose source pixels are saturated or masked are left out; see the [specification](../references/specifications.md#on-demand-spectrum).

### Alternatives Considered

- Queue spectra like region requests: reuses quotas and recovery but adds a table, polling latency and durable storage for results that are cheap to recompute and cacheable.
- Parse FITS in the browser or Worker: avoids containers, but the Worker lacks the FITS, WCS-SIP, spectral WCS and PSF tooling, and NASA's bucket has not been verified for browser cross-origin range reads.
- Reuse retained region cutouts: free of new transfers, but they hold only the one requested narrow band, so they cannot give a multi-detector spectrum.

## Consequences

Each uncached spectrum occupies a container for one to three minutes (Preview, November 14, 2026: 56 to 91 s alone, about 163 s each when two ran at once on the basic instance; cached repeats under a second), which counts against the monthly cost cap that still needs separate verification. A cold container start adds time before the first answer, and the basic instance type may be slower than the laptop measurement, so Preview timing must be checked. The route is public and unauthenticated, bounded by the two-slot limit, the 125-day span, input validation and caching, not by per-visitor quotas. Spectra reflect public QR3 coverage, so a position seen by few detectors has gaps. On five steady stars brightness at 3.4 micrometres was 2 to 9% below WISE W1 (median 3%); other wavelengths were checked only for smoothness. Very bright stars such as R Draconis saturate the detector and return no measurement. Variable sources mix dates.

The `atlas-spectrum` instance runs on the same container class as the region slots (`atlas-regions`, `atlas-regions-1` to `atlas-regions-4`) under `maxInstances: 5`, with `sleepAfter` of 2 minutes. A spectrum therefore holds one of the five instances for one to three minutes plus the idle period, during which region throughput can drop to four workers, and a spectrum can be refused while five region workers run.

This is an explicit, bounded exception to the rule that no public GET downloads or processes raw FITS. [ADR 0068](0068-region-exposure-playback.md) rejected processing raw FITS on each public GET because it adds unbounded browsing work for imagery. A spectrum reads only small pixel sections and tables for one position from at most 120 exposures, returns one JSON answer, is capped at two per container and 125 days, and is cached at the edge for an hour. It has no per-visitor budget, which [the standards](../references/standards.md) record as a known gap. Its JSON uses its own cache key and stays out of the shared `images` cache of [ADR 0072](0072-shared-image-cache.md).

The FLAGS mask differs from the imagery mask (`QUALITY_BAD_MASK` in `src-worker/inspect_fits.py`): it adds bit 23, which the QR3 FLAGS header names `GHOST_FPA` (light from a bright source on another detector), because ghost light adds directly to a measured flux and the other ghost bits 22 and 24 are already masked; and it omits bit 29, which that header does not define. The validation figures above were measured with this mask.

### Status Notes

For the local app during the authorized branch integration on November 14, 2026. Historical feature-branch checks are recorded in the specification; the integrated app is not deployed to production.

### References

- [Specification: On-Demand Spectrum](../references/specifications.md#on-demand-spectrum)
- [Worker guide](../../src/backend/README.md#on-demand-spectrum)
- [ADR 0046: bounded worker pool](0046-bounded-worker-pool.md)
- [ADR 0068: region exposure playback](0068-region-exposure-playback.md)
- [ADR 0072: shared image cache](0072-shared-image-cache.md)
- Code: `src-worker/spectrum.py`, `src/routes/api/sky/spectrum.ts`, `src/components/atlas-spectrum.tsx`; tests `tests/test_spectrum.py`, `tests/spectrum.test.ts`
