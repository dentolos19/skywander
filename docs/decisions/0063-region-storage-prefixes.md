# 0063. Group Private Assets By Region

- Status: Accepted
- Date: 2026-11-13
- Partially Superseded: Historical-data adapters by [0095](0095-retire-historical-data-adapters.md), November 15, 2026. The original decision below is retained as history.
- Supersedes: Version-root placement from [0017](0017-root-atlas-keys.md), retained by [0052](0052-private-main-bucket.md). The private `main` bucket and strict access remain.

## Context

The user requested `main/regions/<region-id>/<version>/` so a region's related sources, snapshots, and tiles are grouped together. Region UUIDs identify geometry independently of date, wavelength, and inventory. The version hash protects processing identity and must remain unchanged.

## Decision

Place new on-demand assets under `regions/<region-id>/<version>/`. Preserve scientific hashes, source and snapshot IDs, generations, and public URLs. Use the request's persisted region UUID.

Deploy a reader validating both historical and region-scoped prefixes and a writer using the region prefix. Copy existing objects and compare SHA-256 contents before atomically updating catalog references. Drain queued and active work; hold catalog write locks during migration while reads remain available. Delete old keys only after existing imagery loads from the new paths.

### Alternatives Considered

Keeping version hashes at the root does not provide the requested grouping. Coordinate folders require formatting and precision conventions and do not distinguish widths. Removing versions would mix incompatible inventories and processing results.

## Consequences

Region assets are easier to locate. Tile reuse remains scoped to one region/version. Migration temporarily duplicates objects and blocks catalog mutations while allowing reads. Compatible readers support unmigrated environments; older writers must be drained before migration so they cannot recreate legacy keys.

### Candidate Evidence Integration — November 13, 2026

The integrated candidate catalog adds generation-owned cutout keys and exposure-summary keys. The same storage decision applies: when the tables exist, the migration locks them, validates ownership through the request, committed generation and snapshot version, and rewrites their metadata only after verified copies. Unsupported or ambiguous evidence stops migration. A second locked verification phase checks the committed regional references and destinations before deleting legacy objects. This fixes reference coverage without changing scientific identities or permitting data loss on metadata rollback. Environments without candidate tables retain the original source/snapshot migration path.

### Status Notes

Rollout is recorded in the development guide.

### References

- [Storage Contract](../references/specifications.md#atlas-storage-buckets).
- [Worker Paths And Migration](../../src/backend/README.md#atlas-products).
- [Retirement Of The Migration Utility](0095-retire-historical-data-adapters.md).
