# 0025. Persist coverage-dependent moving-frame retries

- Status: Accepted
- Date: 2026-10-24
- Supersedes: The cross-run deferral mechanism in [0022](0022-moving-object-regions.md). Extends catch-up in [0011](0011-automatic-pipeline-catch-up.md).

## Context

The oldest-first source cap repeatedly selected unassessed moving-object frames without enough overlap. When those frames filled the cap, a later bridging exposure could never enter a batch. Retrying identical work also made no publication progress, stopping catch-up.

## Decision

Store coverage-dependent deferrals in `atlas_frame_retries`, keyed by dataset UUID and compatible grid, with the count of published frames when deferred. Leave these frames out of capped selection until that grid gains a publication. Count a committed deferral as catch-up progress so subsequent untried sources can enter another batch. Stop continuation when only unchanged waiting frames remain.

Use a separate additive table to keep immutable published/rejected observations and their existing status and asset constraints intact. Database state survives cache eviction, process interruption, and fresh runners.

### Alternatives Considered

- A local retry journal would require new cache persistence rules and would not coordinate independent runners.
- Adding a mutable deferred observation status would change publication-row semantics and constraints.
- Raising or ignoring the source cap would remove the existing bound without resolving fair selection.

## Consequences

Ingestion needs the additive migration. Waiting frames do not consume source slots until published coverage changes; rejected frames and failed publications do not wake them. A new revision or processing fingerprint has a separate identity and remains discoverable. Deferral records for completed identities may remain, but published/rejected rows take precedence during selection.

### Status Notes

Implemented locally; production migration and catch-up are unverified.

### References

- [Specification](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#moving-object-regions) and [pipeline operations](https://github.com/dentolos19/skywander/blob/5428c80/src/backend/README.md#moving-object-regions).
- Historical retry selection and processing code were retired by [0044](0044-retire-preprocessing-paths.md); the additive retry migration and stored rows remain.
