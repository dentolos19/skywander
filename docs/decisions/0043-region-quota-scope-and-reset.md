# 0043. Scope Region Quotas by Runtime

- Status: Accepted
- Date: 2026-11-09
- Partially Superseded: [0104](0104-shared-processing-quota-visibility.md) raises the numeric production quotas and adds read-only menu usage. Development scoping and rolling reset behavior remain.
- Supersedes: None. Refines quota behavior described in [0038](0038-cloudflare-region-worker.md) and [0040](0040-public-region-directory.md).

## Context

Anonymous production requests require cost controls, while those rolling attempt and wake quotas interfere with repeated local development. A quota rejection also needs to tell visitors when to try again.

## Decision

Keep the existing production rolling quotas for processing attempts and wake-only retries. Return the calculated reset time in the `retry_at` response field and `Retry-After` header when those quotas reject a request. Present the reset time in the visitor's local time.

Skip the attempt and wake quotas only when the trusted server build reports `import.meta.env.DEV`. A browser input or request header cannot opt production into that mode. Continue enforcing per-request source, byte, elapsed-time, and three-attempt limits in development and production.

### Alternatives Considered

Disabling production quotas would leave public processing exposed to unbounded repeat requests. Requiring developers to wait for rolling windows impedes local work. A client-controlled bypass would let visitors evade production limits.

## Consequences

Local development can submit requests without the rolling attempt and wake limits, but individual jobs remain bounded. Production still limits public demand and can communicate when a quota resets. The runtime mode must be set by the server build, and the exception does not imply any change to deployed production behavior before rollout.

### Status Notes

Implemented locally; production rollout pending.

### References

- [Region Quotas](../references/specifications.md#on-demand-spherex-regions).
- [Development Usage](../guides/development.md).
- [Public Region Directory](0040-public-region-directory.md).
