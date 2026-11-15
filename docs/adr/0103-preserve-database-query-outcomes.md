# 0103: Preserve Query Outcomes During Connection Cleanup

Status: Accepted. Deployed on November 15, 2026 in [run 43731791942](https://github.com/dentolos19/tekong/actions/runs/43731791942). See the [rollout record](../deployment.md#worker-instance-handover--november-15-2026); production database-failure recovery was not exercised.
Date: 2026-11-15
Supersedes: None

## Context

The request-scoped database query helper closes its connection after every use. A failed close previously replaced a successful read or obscured the original query failure with a second service error. Connection and query waits also need explicit bounds during catalog outages.

## Decision

Retain the original query outcome when closing its connection fails, recording a sanitized warning. Continue closing connections on success, failure, and interruption, and validate returned rows before exposing them. Bound connection establishment to 10 seconds and query execution to 15 seconds. Report catalog unavailability with retry guidance and unknown coverage rather than implying an empty result.

This changes only the shared catalog query helper. It does not retry SQL statements, alter transactional admission or publication, or treat uncertain writes as successful. See the [reliability specification](../specs.md#cloudflare-failure-recovery).

## Alternatives Considered

Failing an otherwise successful read on cleanup preserves the previous behavior but gives visitors a misleading failure and encourages redundant retries. Automatically retrying database statements would introduce uncertainty around write outcomes and is unnecessary for this correction.

## Consequences

Successful reads survive cleanup failures, and query errors remain specific and private. Cleanup is still attempted with its five-second close timeout. A failed close is observable and can require operator investigation; it does not establish that the underlying connection was released. No schema changes are required.

## References

- [Database Helper](../../src/lib/database/database.server.ts).
- [Effect Boundary Tests](../../tests/effect.test.ts).
