# 0053. Retire Unused Preprocessing Catalog Tables

- Status: Accepted
- Date: 2026-11-10
- Supersedes: Preservation of obsolete fixed-field table declarations and rows in [0044](0044-retire-preprocessing-paths.md). Its retired entry points, preserved historical migrations and ADRs, and shared scientific processing remain.

## Context

The user requested removal of unnecessary database state while preparing the on-demand deployment. Seven tables support only the retired observation, fixed-field, or weekly-comparison paths. Keeping their declarations would retain an unused catalog alongside the five tables used by on-demand work.

## Decision

Remove the unused declarations and prepare an ordered migration dropping `atlas_bookmarks`, `atlas_comparisons`, `atlas_discovery_windows`, `atlas_frame_retries`, `atlas_mosaics`, `atlas_observations`, and `atlas_refreshes`. Preserve migration history and ADRs. Retain `atlas_sources`, `atlas_snapshots`, `atlas_regions`, `atlas_region_requests`, and `atlas_region_generations` for on-demand assessments, imagery, jobs, and committed evidence.

The drop migration does not remove rows from the retained source and snapshot tables. Handle obsolete preprocessing rows and objects separately after verifying that no committed on-demand generation needs them. Coordinate the schema change and destructive cleanup with the new release: the previously deployed preprocessed release depended on the retired catalog.

### Alternatives Considered

Keeping every legacy table avoids an immediate data deletion but leaves unused schema in the active contract. Dropping the shared source or snapshot tables would also remove data required for on-demand processing. Rewriting historical migrations would make existing installations diverge.

## Consequences

The migration removes the seven retired tables and their contents. It leaves on-demand schema and data intact. An interrupted release after a migration can leave an older application without tables it uses, so use a deliberate cutover and recovery plan. Production migration and separately scoped legacy-row cleanup are recorded in the [cutover record](../guides/deployment.md).

### Status Notes

Production migration completed on November 10, 2026; see the [cutover record](../guides/deployment.md).

### References

- [Catalog Specification](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#atlas-table-names).
- [Cleanup Migration](../../migrations/20261110154457_retire_preprocessing_tables/migration.sql).
- [Current Schema](../../src/lib/database/schema.ts).
