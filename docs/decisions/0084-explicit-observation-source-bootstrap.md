# 0084. Bootstrap Partial Observation Metadata From Explicit S3 Keys

- Status: Accepted
- Date: 2026-11-15
- Related: [0082](0082-s3-observation-index.md) establishes the metadata index, and [0083](0083-live-irsa-with-index-fallback.md) establishes live-first discovery with indexed fallback. Both remain in effect.

## Context

The full public S3 archive takes time to index, and live IRSA services can be intermittently unavailable. The challenge emphasizes real, multi-epoch observations at five example targets; Navigator guidance also stresses matching wavelength, WCS alignment, quality flags, and proper motion when comparing them. An operator may already know source keys for useful fields, but those keys alone do not describe complete sky coverage.

## Decision

Allow an operator to seed a bounded list of explicit DR1 or QR3 Level 2 spectral-image keys into unfinished observation-index scans. Verify every key against the fixed public NASA S3 bucket with a fresh HEAD and an ETag-conditioned, bounded FITS header read before publishing metadata. Mark each entry as a seed and keep the partition and index incomplete. Normal partition enumeration confirms seen seeds and removes unconfirmed seeds when it completes. Already completed or independently published partitions must use a full refresh instead.

This is an optional metadata bootstrap within the existing index, not a public endpoint or a replacement for live-first discovery and ongoing S3 enumeration. Preserve the live failure fallback, frozen source ETags, scientific masks, and on-demand image processing. A request using an incomplete indexed inventory records and displays that its latest analysis may omit observations; an incomplete empty index is unknown coverage. Refreshing the analysis is explicit and can find additional observations after indexing progresses.

### Alternatives Considered

- Waiting for full-archive enumeration avoids selected seeds, but can leave known fields unavailable while IRSA is unreliable and backfill is incomplete.
- Treating selected keys as a complete partition would incorrectly report absent observations and conceal unindexed dates.
- Preparing or bundling images would violate the on-demand processing choice and could give a false impression of full target coverage.

## Consequences

Verified source hints make specific fields discoverable during partial bootstrap, without asserting that the surrounding archive has been fully searched. Operators still need trustworthy keys and must complete normal indexing; header geometry and detector-band candidates do not prove usable pixels at a particular wavelength or target position. Additional S3 requests, temporary incomplete results, and repeated explicit analysis refreshes are expected. Published generations remain readable and are not automatically regenerated.

### Status Notes

Implemented and exercised locally on November 15, 2026; not deployed to production.

### References

- [Metadata Index Specification](../references/specifications.md#observation-metadata-index).
- [Index Operations](../../src/backend/README.md#observation-metadata-index).
- [Navigator Guidance On Multi-Epoch Data](https://github.com/nasa/spaceapps/discussions/2165) and [Wavelength And Alignment](https://github.com/nasa/spaceapps/discussions/1847).
- [IRSA SIA Reports](https://github.com/nasa/spaceapps/discussions/2218) and [TAP Reports](https://github.com/nasa/spaceapps/discussions/2183).
- [Official SPHEREx Data Access](https://caltech-ipac.github.io/spherex-archive-documentation/spherex-data-access/).
