# 0013. Store atlas products in a dedicated Neon bucket

- Status: Superseded by 0052
- Date: 2026-10-17
- Amendment: The key prefix is superseded by [ADR 0017](0017-root-atlas-keys.md).
- Supersedes: The R2 provider choice in [0004](0004-r2-for-pipeline-outputs.md) and the single-bucket placement retained by [0007](0007-automated-sky-catalog.md).

## Context

The user created a private `atlas` bucket alongside `main` in the production Neon branch and requested matching application and Compose changes. The pipeline and authenticated reader previously placed every product in `main`. Existing catalog rows identify immutable assets by object key, so changing keys or immediately removing old objects would break published comparisons and pipeline references.

## Decision

Write `atlas/` keys to the private Neon `atlas` bucket. Keep retained observation assets in `main`. Preserve object keys, catalog rows, and app-owned resource URLs. Both the pipeline and app read atlas assets from `atlas`, falling back to `main` only after HTTP 404. Other storage errors remain failures. Local S3Mock creates both buckets.

Keeping keys and a read fallback lets new publications use the requested bucket while existing comparisons remain readable. Use the existing S3 endpoint and credentials with path-style SigV4 requests. This task verifies bucket existence through Neon but does not move production objects or deploy the change.

### Alternatives Considered

- Keeping all writes in `main` would ignore the requested storage separation.
- Copying every existing atlas object before switching readers would require a separate production migration and verification. The fallback supports the transition without that prerequisite.

## Consequences

No database migration, reprocessing, or new environment setting is required. Legacy reads can require two requests. Retain old `main` objects until a separately verified migration has copied them; removing the fallback before then would break saved comparisons and incremental ingestion. Bucket separation does not change upload-before-publication guarantees or make assets public.

### Status Notes

Dedicated bucket placement is superseded by [ADR 0052](0052-private-main-bucket.md). [ADR 0016](0016-strict-storage-buckets.md) previously superseded the temporary legacy read fallback.

### References

- [Storage specification](../references/specifications.md#atlas-storage-buckets).
- [Pipeline operations](../../src/backend/README.md#atlas-products).
- [Neon S3 compatibility](https://neon.com/docs/storage/s3-compatibility).
- [Python storage](../../src/backend/publish.py) and [authenticated reader](../../src/lib/atlas/manifest.server.ts).
