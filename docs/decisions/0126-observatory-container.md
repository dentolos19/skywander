# 0126. Name the Container for Its Work

- Status: Accepted
- Date: 2026-12-26

## Context

The container was `skywander-backend`, on the `Backend` Durable Object class. That says where the code runs, not what it does.

## Decision

The container is `skywander-observatory`, on the `Observatory` class behind the `OBSERVATORY` binding. It processes sky regions, detects moving objects, reads spectra, and indexes observations. The Python code stays in `src/backend/`.

Alchemy cannot rename a container application, and Cloudflare allows one application for each Durable Object namespace. The new container is therefore a new resource, and production switches in three deployments:

1. Add `Observatory` beside `Backend`, send new work to it, and lift the App's removal protection.
2. Remove `Backend` and its container, once its jobs have finished.
3. Restore the protection.

`Backend` only stored the watches of running jobs, so nothing is copied. The database and bucket are untouched and stay protected throughout.

## Consequences

- Work always has a container to reach during the switch.
- This replaces the names in decision [0114](0114-backend-container.md); the rest of it stands.
