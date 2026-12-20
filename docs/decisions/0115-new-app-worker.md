# 0115. Deploy the App as a New Worker and Move the Domain

- Status: Accepted
- Date: 2026-12-20
- Supersedes: The adoption of the Worker deployed before Alchemy in [0111](0111-alchemy-and-infisical.md), and the deletion of its `Worker` Durable Object class in [0114](0114-backend-container.md).

## Context

The production stage was to adopt the `tekong` Worker that the `cf` CLI had deployed. The first deploy from `main` on December 20, 2026 failed before changing it: to declare the new `Backend` class on an existing Worker, Alchemy first uploads a placeholder script that answers every request with a 503, and Cloudflare rejected that placeholder because it did not export the live `Worker` class. Fixing the class would still have served the placeholder on `tekong.dennise.me` until the real upload finished. The user asked for the cutover to keep the app usable.

## Decision

- **Worker**: The app deploys as a new Worker, `tekong-app` (`tekong-app-<stage>` elsewhere), named like `tekong-backend`. The stack no longer adopts existing resources.
- **Cutover**: The new Worker was deployed and checked on its `workers.dev` URL against the production D1 database and R2 bucket. The `tekong.dennise.me` custom domain was then moved to it with the Workers domains API and `override_existing_origin`, which switched it in under a second with no failed requests.
- **Rollback**: The old `tekong` Worker and its `tekong-worker` container stay deployed, without their cron, for a week. Moving the domain back to `tekong` restores the Neon-backed release.

### Alternatives Considered

- **Adopt the old Worker.** It serves a 503 placeholder during the deploy and needs the old class kept or tombstoned.
- **Detach the domain, then deploy.** The site is down until the new Worker attaches it.

## Consequences

- The old `tekong` Worker and its container application are deleted, and Neon retired, a week after the cutover in the [migration plan](../plans/2026-12-19-alchemy-d1-r2-migration.md).
- A rollback loses requests made after the cutover, which live only in D1.

### References

- [Deployment](../guides/deployment.md#stages).
