# Agent Instructions

Skywander is a public Sky Viewer for exploring the night sky, with on-demand NASA SPHEREx imagery for a closer look at a chosen region. It began as Space Tekong, built by Team Tekong for the NASA Space Apps Challenge 2026. It runs on Cloudflare Workers at [skywander.dennise.me](https://skywander.dennise.me), with a Python backend in Cloudflare Containers.

## Commands

- `just check`: Lints, formats, and type checks. It can rewrite files.
- `just test`: Runs every test. It needs no services.
- `bun test tests/<topic>.test.ts`: Runs one TypeScript test file.
- `uv run python -m unittest discover -s tests -p test_<topic>.py`: Runs one Python test file.
- `just secure`: Runs the [security checks](docs/guides/security-checks.md). It needs Docker and uv.

## Rules

- Pushing to `main` deploys production.
- Never present visual changes, snapshots, or candidates as confirmed discoveries, and never show failed, partial, or unknown coverage as empty.
- Use Sky names for the general viewer and Atlas names for SPHEREx data. Read the [Engineering Standards](docs/references/standards.md) before changing requests, storage, containers, or the database.
- Read [Backend](src/backend/README.md) before changing processing or the index, and raise the matching version when results change.
- When a feature changes, update its guided walkthrough and its [specification](docs/references/specifications.md) in the same change.
- Keep downloads, generated products, and temporary scripts in `.tmp/`.
- Rate limiter `namespaceId`s are shared by every Worker in the Cloudflare account. Skywander uses the 1600s.

## Effect

Before writing Effect code, read `node_modules/effect/AGENTS.md` completely and follow its links when needed. For APIs it does not cover, search `node_modules/effect/src`.

## Documentation

- [Product Specifications](PRODUCT.md)
- [Design System](DESIGN.md)
- [Documentation Guidelines](docs/README.md)
- [Local Development](docs/guides/development.md)
- [Deployment](docs/guides/deployment.md)
- [Backend Operations](docs/guides/backend-operations.md)
- [Security Checks](docs/guides/security-checks.md)
