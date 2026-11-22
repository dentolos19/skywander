# 0071. Cache Library Thumbnails At The Edge

- Status: Accepted
- Date: 2026-11-14
- Amendment: The preview-only namespace and scope are superseded by [ADR 0072](0072-shared-image-cache.md); Library validation and versioned URLs remain.
- Supersedes: Direct browser-to-SkyView delivery in [ADR 0070](0070-library-preview-mosaics.md). Its survey and framing decisions remain.

## Context

NASA SkyView renders Library cutouts on demand. Direct image requests leave every uncached browser waiting for that rendering. The user requested faster repeat loading through cached thumbnails and an explanation of the cache flow. The app already runs on Cloudflare Workers.

## Decision

Serve catalog thumbnails through versioned, same-origin URLs. Use a named Cloudflare Cache API cache and public browser caching, both with a 30-day freshness lifetime. On a miss, fetch the fixed SkyView query, validate the bounded JPEG, and store the image before responding. Allow only bundled catalog previews, rather than accepting arbitrary coordinates, image parameters, or upstream URLs. Expose cache outcome headers for inspection.

This reuses the Worker runtime without a new storage binding, secret, database table, or background job. The [specification](../references/specifications.md#celestial-objects) owns the endpoint, key, validation, and header contract.

### Alternatives Considered

Browser caching alone cannot share a generated thumbnail with another visitor. Durable object storage would retain shared images across edge locations and eviction, but adds persistence and lifecycle management for a small, reproducible reference cache. A build-time collection would need a complete successful upstream fetch before release and ongoing image publication.

## Consequences

Warm browser requests avoid the server; warm edge requests avoid SkyView. Edge cache copies are local to each Cloudflare data center and may be evicted before the freshness lifetime. The first request at a cold location still depends on SkyView availability and rendering time. This is a cache, not a durable image archive. Changing rendering settings requires a new URL/cache version. Failed or invalid upstream images are not cached. Cache failures leave a valid image usable through browser caching.

### Status Notes

Implemented locally; production rollout not verified.

### References

- [Cloudflare Cache API](https://developers.cloudflare.com/workers/runtime-apis/cache/).
- [Library Specification](../references/specifications.md#celestial-objects).
- [Viewer Usage And Cache Inspection](../guides/development.md).
- [Cache Implementation](../../src/lib/sky/previews.server.ts).
