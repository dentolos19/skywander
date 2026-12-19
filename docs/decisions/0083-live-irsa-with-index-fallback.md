# 0083. Prefer Live IRSA With An Indexed Fallback

- Status: Accepted
- Date: 2026-11-15
- Supersedes: The index-only provider policy in [0082](0082-s3-observation-index.md). Its metadata index, maintenance, publication safety, and on-demand image processing remain.

## Context

The initial S3 catalog takes time to populate. The user requested live IRSA queries with indexed SPHEREx discovery as a fallback so a healthy archive can serve fields before the local catalog covers them.

## Decision

Use bounded IRSA TAP queries first for date availability and counts. Use bounded SIA queries first for worker and QR3 spectrum discovery, searching the applicable wide/deep collections together. If a live request fails, times out, or returns malformed metadata, discard its results and query the published Neon index for the entire operation. A successful live empty response is authoritative for that query and does not trigger fallback. Explicit worker inventory overflow remains a work limit, so a smaller indexed subset cannot bypass it.

Preserve canonical S3 identities across providers, existing source validation, and frozen ETags. Image bytes still come directly from S3 only when requested. Do not merge successful live collections with a partial fallback, or write live responses into the independently scanned index. Show the fallback provider and retain incomplete-index warnings. A failed live lookup followed by incomplete-empty metadata remains unavailable, not confirmed absent coverage.

Use processing version 11 and spectrum engine 8 / cache v10 to separate results from index-only discovery. Historical generations remain readable. Refresh/index maintenance continues independently; no database migration is needed. Deploy matching readers and containers together after draining incompatible workers.

### Alternatives Considered

- Index-only discovery preserves independence but blocks new fields during bootstrap.
- Combining partial live and indexed results can hide failed collection coverage and mix completeness guarantees.
- Falling back on a valid zero result obscures the distinction between a successful query and service failure.

## Consequences

Healthy IRSA queries can serve new fields immediately. Outages add a bounded live-query delay before fallback, and fallback coverage remains limited by the index. The application can still be unavailable when both providers fail. Availability remains candidate metadata rather than guaranteed narrow-band usable pixels.

### Status Notes

Implemented locally; not deployed.

### References

- [Metadata Index Specification](../references/specifications.md#observation-metadata-index).
- [Worker Operations](../../src/backend/README.md#observation-metadata-index).
- [Official SPHEREx Data Access](https://caltech-ipac.github.io/spherex-archive-documentation/spherex-data-access/).
