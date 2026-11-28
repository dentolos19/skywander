# Agent Instructions

Space Tekong is a public Sky Viewer for exploring known celestial objects and requesting on-demand NASA SPHEREx imagery, built by Team Tekong for the NASA Space Apps Challenge 2026. It runs on Cloudflare Workers at [tekong.dennise.me](https://tekong.dennise.me), with a Python processing worker in Cloudflare Containers.

## Commands

- `just setup`: Install dependencies and apply migrations to local services. Pass `mode=prerun` to leave the services running.
- `just install`: Install Bun and uv dependencies from the lockfiles.
- `just start`: Run the app with local Postgres and S3Mock.
- `just worker`: Drain queued region and product requests.
- `just compose`: Start local Postgres and S3Mock. Skipped when `CI=true`.
- `just decompose`: Stop local Postgres and S3Mock. Skipped when `CI=true`.
- `just build`: Build the production output.
- `just check`: Lint, format, and type-check TypeScript and Python.
- `just test`: Run the TypeScript test suites.
- `just migrate`: Apply database migrations.
- `just index [pages]`: Run a bounded observation metadata batch.
- `just deploy`: Build, migrate, and deploy to production.

## Stack

TanStack Start, React, TypeScript, Effect, Tailwind CSS, and shadcn/ui on Cloudflare Workers; a Python worker in Cloudflare Containers (`src-worker/`); Postgres with Drizzle; private S3-compatible storage (Neon in production, S3Mock locally); and Bun, uv, and Just for tooling.

## Rules

- Use Sky names and `src/lib/sky/` for the general viewer, and reserve Atlas names and `src/lib/atlas/` for SPHEREx imagery, requests, processing, and storage.
- Never present visual changes, cumulative snapshots, or candidates as confirmed discoveries, and never label failed, partial, or unknown coverage as empty.
- When changing a feature or workflow, update its guided walkthrough lessons, completion events, targets, and unavailable-data paths in the same change.
- Follow the [Engineering Standards](docs/references/standards.md), and update the [Feature Specifications](docs/references/specifications.md) when a feature contract changes. See [decision 0110](docs/decisions/0110-reference-material.md).
- Read [Worker Operations](src-worker/README.md) before changing processing, storage, indexing, or recovery in `src-worker/`.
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
