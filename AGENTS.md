# Agent Instructions

Space Tekong is a public Sky Viewer for exploring known celestial objects and requesting on-demand NASA SPHEREx imagery, built by Team Tekong for the NASA Space Apps Challenge 2026.

## Stack

TanStack Start, React, TypeScript, Effect, Tailwind CSS, and shadcn/ui on Cloudflare Workers; a Python worker in Cloudflare Containers (`src-worker/`); Postgres with Drizzle; and private S3-compatible storage (Neon in production, S3Mock locally).

## Commands

- `just setup`: Install dependencies and apply migrations to local services.
- `just start`: Run the app with local Postgres and S3Mock.
- `just check`: Lint, format, and type-check TypeScript and Python.
- `just test`: Run the TypeScript test suites.
- `just build`: Build the production output.
- `just migrate`: Apply database migrations.
- `just worker`: Drain queued region and product requests.
- `just index [pages]`: Run a bounded observation metadata batch.
- `just deploy`: Build, migrate, and deploy to production.

## Rules

- Use **Sky** names and `src/lib/sky/` for the general viewer, and reserve **Atlas** names and `src/lib/atlas/` for SPHEREx imagery, requests, processing, and storage.
- Never present visual changes, cumulative snapshots, or candidates as confirmed discoveries, and never label failed, partial, or unknown coverage as empty.
- When changing a feature or workflow, update its guided walkthrough lessons, completion events, targets, and unavailable-data paths in the same change.
- Keep downloads, generated products, logs, and temporary scripts under the gitignored `.tmp/` directory.
- Branch names use `feature/<thing>`, `fix/<thing>`, or `chore/<thing>`.

## Effect

This repository uses the Effect Typescript library.

Before writing any Effect code, first read `node_modules/effect/AGENTS.md`
**completely**, and follow the links in the file when required.

If you need to learn more about particular Effect apis and concepts that the
guide doesn't cover, search through the source code in `node_modules/effect/src`.

## Documents

- [`PRODUCT.md`](PRODUCT.md): Purpose, users, features, and scope.
- [`DESIGN.md`](DESIGN.md): Design system and UI rules.
- [`docs/README.md`](docs/README.md): Documentation guidelines and decision template.
- [Development Guide](docs/guides/development.md): Local setup, services, worker, and checks.
- [Deployment Guide](docs/guides/deployment.md): Production deployment and version cutovers.
- [Worker Operations](src-worker/README.md): Processing, storage, indexing, and recovery.
- [Feature Specifications](docs/references/specifications.md) and [Engineering Standards](docs/references/standards.md): Detailed contracts.
