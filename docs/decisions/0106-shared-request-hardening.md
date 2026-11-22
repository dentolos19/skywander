# 0106. Share Request Guards and Add Baseline Security Headers

- Status: Accepted
- Date: 2026-11-17
- Supersedes: None. Extends the public error contract in [0102](0102-bounded-container-recovery.md) and the image sandbox in [0072](0072-shared-image-cache.md).

## Context

Same-origin checks, bounded JSON bodies, day-scoped client digests, UUID validation, and Cache API reads were copied across region, product, overlay, spectrum, and image handlers. The copies had drifted: product bodies reported region wording, and the overlay and spectrum routes ran without the catalog routes' defect handling, so an unexpected failure produced an unformatted 500 instead of a sanitized `no-store` reply. App responses also carried no framing, referrer, or transport policy. The container's private endpoints could drop a connection on an unexpected exception and let `HEAD /spectrum` start an archive read.

## Decision

Keep one server request module, `src/lib/http.server.ts`, for request guards, bounded body reads, edge-cache access, error responses, and defect handling. Every public route maps expected `AtlasDataError` failures to their status and unexpected defects to a sanitized 503 with `Retry-After: 60`. The Worker entry adds baseline headers to every response without overriding a route's own policy: `frame-ancestors 'none'`, `base-uri 'self'`, and `object-src 'none'` CSP directives, a restrictive `Permissions-Policy`, `strict-origin-when-cross-origin` referrers, HSTS, and `nosniff`. The container's private HTTP handlers share `src-worker/serving.py`, which always answers JSON and rejects `HEAD /spectrum`.

A shared module keeps each contract in one place, so a fix applies to every route. Limiting the default CSP to framing, base, and plugin directives hardens the site without restricting Aladin Lite's scripts, WebAssembly, or remote survey tiles.

### Alternatives Considered

- **Keep the per-route copies.** Rejected because they had already diverged in wording and failure handling.
- **Ship a full script and connect CSP.** Deferred. Aladin Lite, remote HiPS surveys, and catalog services need an audited allowlist and browser verification first.
- **Set headers only in Cloudflare dashboard rules.** Rejected because local development would differ from production and the policy would live outside the repository.

## Consequences

- Region and product mutations keep their same-origin, 2 KiB JSON, and quota contracts, with noun-specific messages.
- Overlay and spectrum defects now return a sanitized 503 instead of an unformatted 500.
- The site can no longer be framed by other origins. Embedding it elsewhere requires changing `frame-ancestors`.
- HSTS applies after the first HTTPS visit; the custom domain already serves HTTPS only.
- A full script CSP remains follow-up work.

### Status Notes

Implemented locally on November 17, 2026; deployment pending.

### References

- [Specification](../references/specifications.md#request-hardening).
- [Standards](../references/standards.md#service-failure-contracts).
- Implementation: `src/lib/http.server.ts`, `src/server.ts`, `src-worker/serving.py`.
