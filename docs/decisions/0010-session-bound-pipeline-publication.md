# 0010. Session-bound pipeline publication

- Status: Superseded in part by 0112
- Date: 2026-10-11
- Supersedes: None. Refines publication locks in ADRs 0007 and 0008.

## Context

Python ingestion uses Postgres session advisory locks to choose persistent calibration and publish catalog rows exclusively. Archive discovery and FITS processing can leave that session idle for long periods. A CI run lost its database connection during discovery, and transaction pooling cannot preserve the session ownership these locks need.

## Decision

Use one direct database session for Python publication, keep it active while processing, and fail the run if it is lost. Preserve the original connection failure during cleanup.

A direct session preserves lock ownership across processing steps. Keeping that session active addresses long idle periods. Failing instead of transparently reconnecting prevents publication from continuing on a new session that does not own the original locks.

### Alternatives Considered

Neon's transaction-pooled endpoint does not provide the required session lock lifetime. Automatic reconnection would restore connectivity but lose exclusive ownership. A fresh run can instead resume from committed assessments using the existing immutable-publication behavior.

## Consequences

Heartbeats add query load and can keep compute active during ingestion. Interrupted sessions produce an explicit failure and require a new run. Already committed products remain available. Direct connectivity alone does not prove successful production ingestion; operational validation remains separate.

### Status Notes

The October 11, 2026 production CI run verified session continuity through source assessment; weekly publication remains unverified. Date note: 2026-10-11, recorded from the Image Pipeline task.

### References

- [Publication sessions and failure handling](../references/standards.md#publication).
- [Validation and rollout](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#acceptance-and-remaining-validation).
- [Observation catalog](0007-automated-sky-catalog.md) and [weekly atlas](0008-weekly-sky-map.md).
