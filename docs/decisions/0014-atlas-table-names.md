# 0014. Use atlas names for catalog tables

- Status: Accepted
- Date: 2026-10-17
- Supersedes: Table naming in [0007](0007-automated-sky-catalog.md) and [0008](0008-weekly-sky-map.md). Their catalog and product behavior remains.

## Context

The user requested one `atlas_` prefix for catalog tables. The retained `sky` table includes published and rejected individual observation assessments, while mosaics and comparisons describe derived products. Existing IDs, metadata, assets, and comparison relationships must survive the rename.

## Decision

Rename `sky` to `atlas_observations`, `sky_bookmarks` to `atlas_bookmarks`, `sky_mosaics` to `atlas_mosaics`, and `sky_comparisons` to `atlas_comparisons`. Keep `atlas_sources`. Choose observations rather than images because each row records an observation revision and assessment, including rejections with no image assets.

Use a new Drizzle migration with PostgreSQL table, explicit check-constraint, and index renames. Preserve prior migrations. Update the Python pipeline, TypeScript SQL, schema exports, and tests together. Keep API URLs, object keys, IDs, and ingestion fingerprints unchanged.

### Alternatives Considered

- `atlas_images` would suggest every row has an image asset and blur the distinction between individual observations and derived mosaics.
- Creating replacement tables and copying rows would add unnecessary data movement and relationship repair. PostgreSQL renames preserve table identities and existing relationships.

## Consequences

The migration requires a coordinated schema/application rollout. Pause ingestion before production migration and deploy the matching Worker during the same maintenance window. Earlier application and pipeline versions query old names and cannot run after migration. No compatibility views are introduced. Local validation does not apply the production migration.

### References

- [Catalog rename specification](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#atlas-table-names).
- [Migration](../../migrations/20261017083935_renamed_atlas_tables/migration.sql).
- [Schema](../../src/lib/database/schema.ts) and [migration preservation test](../../tests/test_database.py).
