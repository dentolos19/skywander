# 0082. Index Public S3 Observations In Neon

- Status: Superseded in part by 0112
- Date: 2026-11-15
- Supersedes: Live IRSA discovery in [0076](0076-dr1-and-qr3-image-discovery.md), the live TAP provider and shared lookup lock in [0077](0077-coverage-aware-region-selection.md), and the spectrum discovery provider in [0074](0074-on-demand-spectrum-in-container-server.md). Their scientific processing and UI contracts remain.
- Partially Superseded: [0083](0083-live-irsa-with-index-fallback.md) replaces the index-only provider policy with live IRSA first and Neon fallback. Indexing and on-demand processing remain.
- Refined: [0109](0109-weekly-scheduled-observation-indexing.md) throttles the production scheduled maintenance cadence to weekly Mondays at 00:00 UTC (`0 0 * * mon`) with a six-day completed-partition refresh window.

## Context

IRSA TAP and SIA outages prevent observation selection and new processing even when the public SPHEREx FITS objects remain accessible on S3. The user requested direct S3 access and an application-owned Neon metadata index, while retaining on-demand image processing. S3 keys identify releases, planning periods, processing versions, and detectors, but do not provide a spatial search.

## Decision

Build a resumable metadata catalog from the official `nasa-irsa-spherex` S3 bucket. List DR1 and QR3 Level 2 spectral images anonymously and read bounded FITS header prefixes for observation time, detector identity, and celestial WCS. Store object keys, ETags, conservative spatial caps, detector wavelength bounds, and provenance in Neon. Index unit-vector bounds with PostgreSQL's built-in box GiST support, avoiding a new database extension while handling RA wrap and poles.

Availability, counts, region discovery, and QR3 spectrum discovery query this index without a live IRSA fallback. Spatial and detector-band matches remain candidates: calibrated per-pixel wavelengths and quality are evaluated only after a user requests processing or a spectrum. Source acquisition uses anonymous, ETag-fenced S3 range reads. Existing IRSA-shaped URLs remain validated provenance identifiers, not network fetch targets.

Checkpoint each S3 page transactionally. During initial bootstrap, publish positive metadata incrementally with an explicit incomplete status; an empty lookup from an incomplete or stale index means unknown coverage. Refreshes keep a partition's prior published scan until its replacement is complete. Failed reads never advance the checkpoint or remove the prior scan. Preserve completed image generations independently of metadata refreshes.

Use the existing Python container image for private, bounded indexing batches, triggered by a production-only Cloudflare cron. Indexing shares the existing five-container application cap and requires no public maintenance endpoint or additional credentials. Local and preview catalogs use an explicit CLI. Image processing remains driven by durable region requests; metadata maintenance never prepares image planes or drains image jobs.

Use processing version 10 because canonical S3 observation identities and discovery scope replace SIA collection identities. Increment the spectrum engine to 7 and its cache namespace to v9 for the same provider transition. Preserve historical generations; drain older containers before admitting incompatible jobs.

### Alternatives Considered

- Retrying or falling back to live IRSA leaves new analyses dependent on the failing service.
- Listing the bucket per public selection repeats an unbounded, nonspatial scan.
- Precomputing images conflicts with the requested on-demand workflow and adds storage and processing costs.
- PostGIS is useful for exact polygon search, but adds an extension dependency for a catalog that needs conservative candidate caps followed by existing FITS checks.

## Consequences

New SPHEREx requests can use indexed observations during IRSA outages. Index bootstrap consumes S3 requests, header bandwidth, Neon storage, and container capacity; it is not instant or free. Incomplete catalogs can omit dates and underestimate counts, so the UI must expose that status and never claim confirmed absence. Metadata caps and wavelength bounds can also include exposures that later yield no usable pixels. The optional AllWISE overlay remains a separate IRSA Gator integration.

The initial metadata seed does not establish full-sky completeness or a production processing rollout. See the current specification for refresh cadence, failure handling, operations, and acceptance checks.

### Status Notes

Implemented locally on November 15, 2026; additive migration and initial metadata applied to Neon. Application and scheduled maintenance are not deployed by this task.

### References

- [Observation Metadata Index Specification](../references/specifications.md#observation-metadata-index).
- [Index Operations](../../src/backend/README.md#observation-metadata-index).
- [IRSA Cloud Access](https://irsa.ipac.caltech.edu/cloud_access/).
- [Cloudflare Scheduled Containers](https://developers.cloudflare.com/containers/examples/cron/).
- [Migration](../../migrations/20261115030947_observation_index/migration.sql).
