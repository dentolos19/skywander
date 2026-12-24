# Agent Instructions

Skywander is a public Sky Viewer for exploring the night sky, with on-demand NASA SPHEREx imagery for a closer look at a chosen region. It began as Space Tekong, built by Team Tekong for the NASA Space Apps Challenge 2026. It runs on Cloudflare Workers at [skywander.dennise.me](https://skywander.dennise.me), with a Python backend in Cloudflare Containers.

## Commands

- `just check`: Lint, format, and type-check TypeScript and Python. It rewrites files.
- `just test`: Run the TypeScript and Python test suites.
- `bun test tests/<topic>.test.ts`: Run one TypeScript test file.
- `uv run python -m unittest discover -s tests -p test_<topic>.py`: Run one Python test file.
- `just secure`: Scan for leaked secrets, vulnerable dependencies, unsafe workflows, and risky code. See [Security Checks](docs/guides/security-checks.md).
- `just plan`: Preview what `just deploy` would create, replace, or change.
- `just drift`: Check whether production differs from the stack, without repairing it. Exits 2 when it does.
- `just deploy`: Apply migrations and deploy to production. Pushing to `main` does the same. Set `environment=<name>` for another stage.

## Rules

- Use Sky names and `src/lib/sky/` for the general viewer, and reserve Atlas names and `src/lib/atlas/` for SPHEREx imagery, requests, processing, and storage.
- Never present visual changes, cumulative snapshots, or candidates as confirmed discoveries, and never label failed, partial, or unknown coverage as empty.
- When changing a feature or workflow, update its guided walkthrough lessons, completion events, targets, and unavailable-data paths in the same change.
- Follow the [Engineering Standards](docs/references/standards.md), and update the [Feature Specifications](docs/references/specifications.md) when a feature contract changes. See [decision 0110](docs/decisions/0110-reference-material.md).
- Read [Backend Operations](src/backend/README.md) before changing processing, storage, indexing, or recovery in `src/backend/`.
- Keep downloads, generated products, logs, and temporary scripts under the gitignored `.tmp/` directory.
- Branch names use `feature/<thing>`, `fix/<thing>`, or `chore/<thing>`.

## Effect

This repository uses the Effect TypeScript library.

- Before writing any Effect code, read `node_modules/effect/AGENTS.md` **completely**, and follow the links in the file when required.
- If you need to learn more about particular Effect APIs and concepts that the guide does not cover, search through the source code in `node_modules/effect/src`.

## Documentation

- [Product Specifications](PRODUCT.md)
- [Design System](DESIGN.md)
- [Documentation Guidelines](docs/README.md)
- [Local Development](docs/guides/development.md)
- [Deployment](docs/guides/deployment.md)
- [Security Checks](docs/guides/security-checks.md)
- [Backend Operations](src/backend/README.md)
