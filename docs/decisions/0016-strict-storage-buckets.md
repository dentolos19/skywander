# 0016. Use one storage bucket per product type

- Status: Superseded in part by 0052
- Date: 2026-10-17
- Amendment: The key prefix is superseded by [ADR 0017](0017-root-atlas-keys.md).
- Supersedes: The legacy atlas read fallback in [0013](0013-dedicated-atlas-bucket.md). Dedicated bucket routing remains.

## Context

The user requested clearing remote application data and files and removing bucket fallbacks. The temporary fallback from `atlas` to `main` is no longer needed for the requested empty catalog. Retaining it would conceal incorrectly placed atlas assets during republishing.

## Decision

Both the Python pipeline and authenticated app reader use `atlas` exclusively for `atlas/` keys and `main` for retained individual observation keys. Missing assets return the existing missing-object error. Preserve transient retries, timeouts, stream limits, authentication, and upload-before-publication behavior. Neither reader tries another bucket.

The requested remote reset clears application rows and all visible objects in both production buckets. Preserve the database schema, migration history, bucket definitions, and credentials. Stop active ingestion before clearing rows, clear objects afterward, and verify empty tables and bucket listings. Do not automatically publish replacement data.

### Alternatives Considered

Keeping the fallback would contradict the request and could silently serve an obsolete object. Copying old atlas assets would retain data that the user asked to remove.

## Consequences

Previously published asset links become unavailable after the reset. The map's reference background remains navigable. Ingestion can repopulate the catalog later; normal schedules are not disabled by the reset. Neon may retain deleted data under its provider history policies, so empty live tables and listings do not establish physical erasure of history.

### Status Notes

Bucket routing is superseded by [ADR 0052](0052-private-main-bucket.md); the no-fallback policy remains.

### References

- [Storage contract](../references/specifications.md#atlas-storage-buckets).
- [Python storage](../../src/backend/publish.py), [app reader](../../src/lib/atlas/manifest.server.ts), and [reader tests](../../tests/storage.test.ts).
