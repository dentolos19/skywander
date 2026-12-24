# 0095. Retire Historical Data Adapters With A Fresh Start

- Status: Accepted
- Date: 2026-11-15
- Supersedes: Historical storage readers and migration in [0063](0063-region-storage-prefixes.md) and [0069](0069-retire-remaining-preprocessing-adapters.md), and inline candidate evidence retention in [0093](0093-on-demand-candidate-searches.md).

## Context

The user authorized clearing all project database and bucket data and removing unused backward compatibility. Current writers publish region-scoped keys and explicit candidate products. Historical version-root storage, inline candidate results, and old label aliases add paths no longer needed after the reset.

## Decision

Clear application tables and all private `main` objects while workers are quiescent, retaining schema, migration history, credentials, and the bucket binding. Require region-scoped snapshot and candidate keys, read candidates only from ready independent products, remove the storage migration utility, and reject retired `objects`/`other` label aliases and QR3-only or unversioned persisted region parameters. Keep generation-owned exposure playback, processing-version fencing, scientific compatibility checks, and live-to-index discovery fallback because current workflows use them.

### Alternatives Considered

Migrating and retaining historical data contradicts the requested complete reset. Removing scientific guards or operational fallbacks merely because they mention compatibility would break current jobs and outage handling. Keeping migration history is necessary to reproduce the schema and apply future migrations.

## Consequences

Old region/product URLs and version-root assets become unavailable. Fresh imagery requires explicit user requests. Scheduled index maintenance can rebuild metadata after production resumes. Local databases using old paths must also be reset before reuse. Empty catalogs and missing evidence must remain navigable in both guided tours. No scientific algorithm or new service is introduced.

### Status Notes

Reset and rollout are recorded in the deployment log.

### References

- [Fresh Data Contract](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#fresh-data-contract).
- [Worker Operations](../../src/backend/README.md#atlas-products).
- [Map Resource Contract](../../src/lib/atlas/map.server.ts).
