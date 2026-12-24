# 0050. Bind Region Jobs To A Scientific Version

- Status: Accepted
- Date: 2026-11-10
- Supersedes: Hash-only enforcement of processing identity in [0035](0035-on-demand-spherex-regions.md). Region identities, immutable generations, and last-good publication remain.

## Context

Request hashes already included the scientific processing version, but saved job parameters did not. A newer worker could resume old assessments or refresh an old request under its previous namespace, mixing incompatible processing rules. Untagged legacy checkpoints cannot establish which worker rules actually produced them.

## Decision

Persist the scientific processing version on each new request and require it to match the running API and worker before retrying, refreshing, or processing that job. Freeze and validate the same version in its inventory. Reject incompatible work rather than relabeling or rebuilding its existing namespace. Load Region submits a new request under the current version; historical cached generations remain readable.

Advance the shared processing version from 4 to 5 for this contract transition. This gives pre-fix untagged requests separate identities from new guarded work without an alternative hashing scheme or a destructive migration. Preserve ordinary request-hash serialization and use the existing JSON parameters and inventory fields.

### Alternatives Considered

Inferring a legacy version from its hash identifies the API that created it, but cannot prove which unguarded worker produced later checkpoints. Assigning a second hash only when a legacy collision occurs introduces two identity rules. Reprocessing old records in place would weaken immutable scientific provenance.

## Consequences

Old cached imagery stays available, but old or untagged jobs require a new Load Region request. Compatible retries retain their inventory and cumulative budgets. No database schema migration or data deletion is needed.

Drain workers using an older scientific version before admitting jobs for a different version. This includes stopping pre-fix workers before version-5 admissions, since those processes cannot enforce the guard. Guarded workers fail incompatible jobs rather than processing them; the queue does not route jobs between concurrently running scientific versions. Version-aware claims would be needed for rolling scientific-version upgrades. This task does not deploy that transition.

### Status Notes

Deployed on November 10, 2026; see the [cutover record](../guides/deployment.md).

### References

- [Processing Specification](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#data-pipeline).
- [Request Contracts](../references/specifications.md#on-demand-spherex-regions).
- [Worker Operations](../../src/backend/README.md#on-demand-worker).
