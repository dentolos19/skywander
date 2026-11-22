# 0072. Share One Images Cache

- Status: Accepted
- Date: 2026-11-14
- Supersedes: Preview-only namespace/scope in [ADR 0071](0071-library-thumbnail-cache.md) and direct browser delivery in [ADR 0029](0029-dss2-mast-mirror.md). Thumbnail validation and the MAST survey choice remain.

## Context

The user requested the cache name `images` and general caching of generated and live-loaded images. Library thumbnails were cached, but object galleries and the reference sky loaded directly from external hosts, and published SPHEREx images only had browser-cache headers.

## Decision

Use one shared Cloudflare Cache API namespace named `images`, through a common server helper. Include Library thumbnails, object-gallery photos, reference-sky tiles, and published SPHEREx tiles, exposure sprites, and candidate cutouts. Keep resource-specific cache keys and freshness lifetimes rather than assigning every image the same policy.

Proxy object photos only from the existing Wikimedia image hosts and reference assets only from the fixed MAST survey prefix. Validate the source/resource before cache access. Published scientific images retain their existing request/generation/resource validation before the storage image cache is consulted. Private storage configuration is checked before cache access, and cached storage keys contain no signed credentials.

This supplies a reusable path for future application images without new infrastructure or mixing scientific metadata into the image cache. Contracts and limits live in the [specification](../references/specifications.md#celestial-objects).

### Alternatives Considered

Renaming the preview cache alone would leave other live and generated image paths outside it. Browser-only caching would not share images between visitors. Durable image storage would add a separate lifecycle to reproducible images and is not needed for this request.

## Consequences

External images now pass through the Worker, adding a cold-request hop and Worker bandwidth. Successful, public image responses share one namespace while keeping independent keys: app URLs for previews/photos/reference tiles and unsigned private-storage object URLs for published scientific assets. Library thumbnails retain 30-day immutable caching; live photos/reference tiles use one day; immutable published products retain one year. Errors, metadata, and private/non-image responses are not stored. SVG responses are sandboxed and served with restrictive CSP and nosniff headers. Browser-generated data URLs do not require a network cache.

The old preview namespace is no longer read or written; its existing entries can expire naturally. Edge copies remain local and evictable. This cache does not replace durable private SPHEREx storage or its authorization and generation checks.

### Status Notes

Implemented locally; production rollout not verified.

### References

- [Image Cache Helper And External Sources](../../src/lib/images.server.ts).
- [Published Image Storage Reader](../../src/lib/atlas/manifest.server.ts).
- [Viewer Usage](../guides/development.md).
- [Cloudflare Cache API](https://developers.cloudflare.com/workers/runtime-apis/cache/).
