# 0119. Container Rollout State

- Status: Accepted
- Date: 2026-12-21

## Context

The weekly drift check reported the `Backend` container on every run after [0118](0118-alchemy-audit-fixes.md). Alchemy `2.0.0-beta.88` waits about a minute for a container rollout to land and then saves the application as it reads back. A rolling rollout in 25% steps takes about three minutes, so the deploy saved the configuration from before the rollout: the previous image, version, and no log shipping. The live application then differed from the saved state until the next deploy that changed the image.

## Decision

- **Patch**: [`patches/@alchemy.run%2Fcloudflare@2.0.0-beta.88.patch`](../../patches/@alchemy.run%2Fcloudflare@2.0.0-beta.88.patch), applied by Bun through `patchedDependencies`, raises that wait from 30 to 300 polls two seconds apart, so a deploy saves the application after the rollout lands.
- **Self-healing deploys**: [`deploy.yml`](../../.github/workflows/deploy.yml) runs `just deploy --yes --detect-drift`. Drift found before a deploy is repaired first, which also rewrites the stale state saved before this patch. The weekly drift check still never repairs.

### Alternatives Considered

- **Immediate rollouts.** They land within the wait, but restart every running job at once, which 0118 set out to avoid.
- **Repairing from the drift workflow.** It runs outside the `Production` environment by design and must only report.

## Consequences

- A deploy that changes the image can take up to ten minutes longer while the rollout lands.
- Remove the patch when Alchemy waits for rolling rollouts itself; Bun fails the install if the patched version no longer matches.
- A deploy also reverts dashboard edits to declared resources before applying the code, as the weekly check would report them.

### References

- [Alchemy Audit Fixes](0118-alchemy-audit-fixes.md).
- [Deployment](../guides/deployment.md).
