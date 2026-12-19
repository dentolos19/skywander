# 0017. Store atlas versions at the bucket root

- Status: Superseded by 0063
- Date: 2026-10-17
- Supersedes: The `atlas/` object-key prefix in [0013](0013-dedicated-atlas-bucket.md) and [0016](0016-strict-storage-buckets.md). Dedicated buckets and strict reads remain.

## Context

Bucket `atlas` contains another `atlas/` directory. The user requested removing that top-level directory. Catalog references identify actual private object keys, and ingestion reuses stored source fragments.

## Decision

Use `<version>/sources/…`, `<version>/weeks/…`, and `<version>/comparisons/…` directly in bucket `atlas`. Retained `sky/` observation assets remain in `main`. Keep processing identities, immutable comparison IDs, app resource URLs, upload-before-publication behavior, and missing-object errors unchanged. Neither client tries another bucket.

Move existing objects through verified copies before updating their catalog references and deleting the original keys. Stop ingestion and use its existing version locks during migration. Preserve upstream metadata and all non-path fields.

### Alternatives Considered

Stripping the prefix only in storage adapters would keep old catalog values, but those values would no longer be actual object keys. Leaving the layout unchanged would not satisfy the request.

## Consequences

The bucket has one directory per atlas version without a redundant wrapper. Existing objects and their database references require a coordinated move. Updated readers and writers must be released before ingestion resumes; older pipeline code would recreate `atlas/`. Acceptance records the storage decision, not a production deployment.

### Status Notes

Superseded by [0063](0063-region-storage-prefixes.md) for current on-demand asset placement. Original decision and rationale follow.

### References

- [Storage specification](../references/specifications.md#atlas-storage-buckets).
- [Pipeline operations](../../src/backend/README.md#atlas-products).
- [Storage reader tests](../../tests/storage.test.ts) and [atlas integration tests](../../tests/test_atlas.py).
