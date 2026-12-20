# 0114. Run Python Only in the Backend Container

- Status: Superseded in part by 0115
- Date: 2026-12-20
- Supersedes: The `tekong-worker` container and `Worker` class of [0111](0111-alchemy-and-infisical.md), and the `data.tekong.internal` host and development-only data route of [0112](0112-d1-r2-and-data-bridge.md).

## Context

The Python source lived in `src-worker/`, outside the app's `src/` tree, and its container and Durable Object class were both named `Worker`, which collides with the Cloudflare Worker that hosts the app. `just worker` and `just index` ran Python on the host against a development-only data route, a second path into D1 and R2 that deployed stages never use.

Under `alchemy dev`, the container never started: local workerd resolves an intercepted hostname through DNS, and `data.tekong.internal` does not exist. Handlers registered with the containers library's `outboundByHost` also live in module state that its proxy entrypoint cannot see under the Vite module runner, so bridge requests hung.

## Decision

- **Layout**: The Python source moves to `src/backend/`.
- **Names**: The container is `tekong-backend`, on the `Backend` Durable Object class behind the `BACKEND` binding.
- **Data Host**: The container's `TEKONG_DATA_URL` is `http://192.0.2.1`, an address reserved for documentation that never reaches a real host. `Backend.onStart` intercepts it and hands its requests to a `DataBridge` entrypoint, which serves them with the Worker's D1 and R2 bindings over the protocol of 0112.
- **Host Python**: Python runs only inside the container. The `just worker` and `just index` recipes and the `/api/internal/data` route are removed. Locally, the index runs by triggering the scheduled handler at `/cdn-cgi/handler/scheduled`.

### Alternatives Considered

- **Keep the hostname and the `outboundByHost` registry.** Both fail under `alchemy dev`, so the container could not be tested locally.
- **Keep the host recipes.** They need a data route that exists only in development, and the container already does the same work.

## Consequences

- The production container is created as `tekong-backend` instead of adopting `tekong-worker`. Deploying deletes the `Worker` Durable Object class, and the old container application must be deleted at the cutover in the [migration plan](../plans/2026-12-19-alchemy-d1-r2-migration.md).
- The index CLI options `--prefix`, `--sources`, and `--loop` have no host path.
- The host spectrum server for systems without Docker uses live IRSA discovery only, with no index fallback.

### References

- [Local Development](../guides/development.md#data-bridge).
- [Backend Operations](../../src/backend/README.md).
