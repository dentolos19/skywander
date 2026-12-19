# Agent Instructions

Space Tekong is a public Sky Viewer for exploring known celestial objects and requesting on-demand NASA SPHEREx imagery, built by Team Tekong for the NASA Space Apps Challenge 2026. It runs on Cloudflare Workers at [tekong.dennise.me](https://tekong.dennise.me), with a Python processing worker in Cloudflare Containers.

## Commands

- `just setup`: Install dependencies.
- `just install`: Install Bun and uv dependencies from the lockfiles and generate the route tree.
- `just start`: Run the app, D1, R2, and the processing container locally with `alchemy dev` on port 3000.
- `just worker`: Drain queued region and product requests against the running `just start`.
- `just index [pages]`: Run a bounded observation metadata batch against the running `just start`.
- `just check`: Lint, format, and type-check TypeScript and Python.
- `just test`: Run the TypeScript and Python test suites.
- `just secure`: Scan for leaked secrets, vulnerable dependencies, unsafe workflows, and risky code. See [Security Checks](docs/guides/security-checks.md).
- `just plan`: Preview what `just deploy` would create, adopt, or change.
- `just deploy`: Create or update every resource, apply migrations, and deploy with Alchemy, using secrets from Infisical. Set `environment=<name>` to deploy another stage.
- `just destroy`: Delete every resource of a stage. Refuses to run without an explicit `environment`.

## Stack

TanStack Start, React, TypeScript, Effect, Tailwind CSS, and shadcn/ui on Base UI, running on Cloudflare Workers and deployed with Alchemy and Infisical; a Python worker in Cloudflare Containers (`src-worker/`) that reaches the data through the Worker; D1 with Drizzle; a private R2 bucket; and Bun, uv, and Just for tooling.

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
- [Security Checks](docs/guides/security-checks.md)
