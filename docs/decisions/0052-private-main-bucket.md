# 0052. Store On-Demand Products In The Private Main Bucket

- Status: Superseded in part by 0112
- Date: 2026-11-10
- Amendment: Region key placement is superseded by [0063](0063-region-storage-prefixes.md); the private `main` bucket and no-fallback decision remain.
- Supersedes: Dedicated `atlas` bucket placement in [0013](0013-dedicated-atlas-bucket.md), product-type bucket routing in [0016](0016-strict-storage-buckets.md), and the bucket choice in [0035](0035-on-demand-spherex-regions.md). Root-level keys from [0017](0017-root-atlas-keys.md), private access, and the no-fallback policy remain.

## Context

The user requested removal of the `atlas` bucket and cleanup of `main` while preparing the on-demand application for deployment. The previous app and worker routed on-demand products to `atlas`, so deleting it before changing those paths would break the new product. The production release before this cutover used the retired preprocessing catalog and `atlas` assets.

## Decision

Use the existing private Neon S3-compatible `main` bucket for all app-owned on-demand source cutouts, aligned FITS files, and HiPS assets. Keep object keys and app-owned snapshot/tile URLs unchanged. Both the authenticated app reader and worker use `main` exclusively, with no bucket fallback. Continue reading public NASA SPHEREx sources separately and anonymously. Local S3Mock initializes `main` for this flow.

Before removing a former `atlas` bucket, preserve any objects needed by committed on-demand generations by copying them to identical keys in `main` and verifying them. Remove obsolete preprocessing objects only as part of a coordinated cutover; do not remove objects needed by active on-demand generations. The November 10 pre-cutover production inventory contained no on-demand region tables, so its observed products were legacy.

### Alternatives Considered

Retaining the dedicated bucket or a fallback would retain the split the user asked to remove. Moving all historical preprocessing objects into `main` would retain obsolete data. Changing object keys would break stored references and immutable app-owned asset URLs.

## Consequences

The app has one private cache bucket and keeps its existing endpoint and credential configuration. Cache objects from an existing on-demand deployment need a verified copy before bucket removal. The older preprocessed release depended on `atlas`, so the production cleanup was coordinated with release. The [cutover record](../guides/deployment.md) records the completed deployment and object removals.

### Status Notes

Production cutover completed across November 10–11, 2026 in Asia/Singapore; see the [cutover record](../guides/deployment.md).

### References

- [Storage Specification](../references/specifications.md#atlas-storage-buckets).
- [Worker Operations](../../src/backend/README.md#atlas-products).
- [Authenticated Reader](../../src/lib/atlas/manifest.server.ts) and [Worker Storage](../../src/backend/publish.py).
