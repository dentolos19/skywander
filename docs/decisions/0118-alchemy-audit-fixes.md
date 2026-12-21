# 0118. Alchemy Audit Fixes

- Status: Accepted
- Date: 2026-12-21

## Context

An audit of the stack against Alchemy `2.0.0-beta.88` on December 20, 2026 found production resources that a rename or a dropped declaration could replace, a deploy that a later push could cancel mid-apply, no check for dashboard edits, an image change that restarted every container instance at once, container logs that never left the container, and an expensive public endpoint with no per-client limit.

## Decision

- **Deploy queueing**: [`deploy.yml`](../../.github/workflows/deploy.yml) sets `cancel-in-progress: false`, so a second push waits.
- **Protection**: `RemovalPolicy.protect` applies to the D1 database, the R2 bucket, and the app Worker (with its Durable Object classes and container) in `production` only.
- **Drift**: [`drift.yml`](../../.github/workflows/drift.yml) runs `just drift` weekly. It never repairs and reports through its exit code.
- **Container**: `rollout: { strategy: "rolling", stepPercentage: 25 }` and `observability: { logs: { enabled: true } }`.
- **Rate limit**: `GET /api/sky/spectrum` checks a `THROTTLE` binding (namespace `1601`, 20 requests per 60 seconds per hashed client address) after the edge cache misses and before the container wakes. A throttled request gets 429 with `Retry-After`. A missing or failing limiter allows the request.
- **Worker observability**: the top-level `enabled: true` flag is set beside the existing logs, traces, and issues.

### Alternatives Considered

- **A zone WAF rule for the endpoint.** The `dennise.me` zone is shared with other apps, and a ruleset owns its whole phase, so one app's stack would overwrite another's.
- **Rate limiting before the cache lookup.** Cached answers cost the container nothing, so counting them would throttle ordinary viewers.
- **Protecting the container separately.** It is declared inside the Worker, so it inherits the policy; its replacement is not routine, since a rollout is an update.

## Consequences

- Deleting or replacing a production resource takes two deploys: one without `protect`, then the change.
- The first deploy after this change shows the `App` and `Backend` updates and a new `THROTTLE` binding, and the observability change starts one rolling container rollout.
- Rolling widens the window in which two image versions run. The cutover procedure in the [deployment guide](../guides/deployment.md#scientific-version-cutovers) already drains admissions and waits for 100%.
- Binding counters are per location and approximate. Namespace IDs `1600` to `1699` are reserved for this app.

### References

- [Deployment](../guides/deployment.md).
- [Backend Hardening](0116-backend-hardening.md).
- [Deploy Without Infisical](0117-no-infisical.md).
