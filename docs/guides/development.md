# Local Development

This guide covers local setup, services, the processing worker, and checks. Product behavior is in [`PRODUCT.md`](../../PRODUCT.md), and detailed contracts are in the [feature specifications](../references/specifications.md).

## Setup

Follow the [README Setup](../../README.md#setup) for prerequisites and the first run. Python uses the version in `.python-version`.

- `just setup` installs dependencies, starts Compose, applies migrations, and stops Compose again. Pass `mode=prerun` to leave the services running.
- `just start` starts Compose, runs `bun run dev` (`cf dev`), and stops Compose when the dev server exits.
- `just compose` and `just decompose` start and stop Postgres and S3Mock manually. When `CI=true`, both skip Docker and commands use the configured endpoints.

## Environments

- `just` loads `.env` by default and `.env.<environment>` when called as `just environment=<name> <recipe>`.
- The development `.env` points to Postgres at `127.0.0.1:5433` and the S3Mock API at `http://127.0.0.1:9090`. S3Mock requires path-style requests and initializes the private `main` bucket.
- `.env.production` selects the Neon database and private Neon S3-compatible `main` bucket. Confirm the selected environment before migrations, `just worker`, or `just index`, because all of them write to the configured services.
- Changing the Compose defaults does not remove existing volumes. Reset persistent local data that uses a retired layout before reusing it.

## Database

- Define tables in `src/lib/database/schema.ts`, run `bun run db:generate` to write SQL migrations to `migrations/`, then run `just migrate`.
- `just migrate` applies every pending migration. Coordinate destructive migrations with deployment when the database still serves an older application.
- `Database` in `src/lib/database/database.server.ts` provides the Drizzle connection as an Effect service. `query(statement, schema)` closes each connection on success, failure, or interruption and validates rows with Effect Schema.

## Processing Worker

- `just worker` drains queued region and product requests with `src-worker/worker.py` and exits. It starts Compose without stopping it, so run `just decompose` afterward.
- `just index [pages]` runs a bounded observation metadata batch (default 10 pages). Repeat it to resume from the saved checkpoint. See [index operations](../../src-worker/README.md#observation-metadata-index).
- The trusted development build bypasses the rolling admission and wake quotas. Per-request source, byte, time, and attempt limits still apply.
- After changing Python worker code or `src-worker/processing-version.json`, restart `bun run dev` so Cloudflare rebuilds the development Container image. Frontend hot reload alone can leave an older Python image running.
- Requests recorded under an older scientific version cannot Retry or Refresh. Create a new request from Regions → New Region → Load Region; cached generations stay readable.
- Source cutouts can persist in `.tmp/atlas-cache/` with verified hashes and a 2 GiB least-recently-used limit.

### Brightness Without Local Containers

Brightness uses the `spectrum` Container by default. On systems without local Containers, start `uv run --locked python src-worker/spectrum_server.py 8765`, then run `VITE_SPECTRUM_PORT=8765 bun run dev`, or set that port in `.env` before `just start`. This fallback is development-only.

### Gateway Certificates

If local network inspection requires an extra trusted gateway CA, place its public PEM at the ignored path `.tmp/gateway-local-ca.crt` before starting `cf dev`. Development configuration forwards it to the Container as `ATLAS_DEV_CA_PEM`; production omits the binding, and Docker excludes the file. See [ADR 0045](../decisions/0045-development-container-ca.md).

## Checks

- `just check` runs lint fixes, formatting, and type checks for TypeScript (`bun lint --fix`, `bun fmt`, `bun check --no-script`) and Python (`ruff check --fix`, `ruff format`, `ty check`). It can rewrite files.
- `just test` starts Compose and runs the TypeScript suites in `tests/*.test.ts`.
- `uv run python -m unittest discover -s tests -v` runs the Python and synthetic FITS tests.
- For Postgres and S3Mock integration checks, run `just compose`, then `ATLAS_INTEGRATION=1 uv run --env-file .env python -m unittest discover -s tests -v`.
- Run `just check` and `just build` before deploying.

## Image Cache

All application images use the shared `images` Cloudflare Cache API namespace through `cachedImage`. Responses carry `X-Image-Cache: HIT`, `MISS`, or `BYPASS`. To inspect the server cache without browser caching, run this twice against the local app:

```sh
curl -sS -D - -o /dev/null -w 'Total: %{time_total}s\n' \
  http://localhost:3000/api/sky/previews/v1/101.2872_-16.7161_2.jpg
```

Rendering changes must bump the route version while keeping the `images` namespace. Changing only response headers does not invalidate images already held by browsers. See [ADR 0071](../decisions/0071-library-thumbnail-cache.md) and [ADR 0072](../decisions/0072-shared-image-cache.md).

## Guided Walkthroughs

- Lessons live in `src/lib/sky/explore-walkthrough.ts` and `src/lib/sky/spherex-walkthrough.ts`. `resolveStep` in `src/lib/sky/walkthrough.ts` chooses the step, and `src/components/sky-walkthrough.tsx` renders it.
- Steps target stable `data-walkthrough` attributes. When a feature or workflow changes, update its lesson steps, completion events, targets, and unavailable messages in the same change.
- Only the invitation acknowledgment is stored, as `tekong.walkthrough.v1` in `localStorage`. Clear it to see the first-visit invitation again.

## Candidate Accuracy Experiments

To repeat the detector study in the [accuracy research](../references/motion-candidate-accuracy.md), place a checksummed native-FITS manifest under `.tmp`, freeze cases with `uv run --locked python tests/benchmark_candidates.py --prepare .tmp/manifest.json .tmp/cases.json`, and run both detector versions on the same archive. Keep inputs and reports under `.tmp`, and do not commit raw images.

## Dependencies and Catalog Data

- Aladin Lite stays on stable 3.8.2 because its registry `latest` tag points to a beta. Drizzle uses the v1 release candidate and its migration format.
- d3-celestial data is pinned to commit `7e720a3de062059d4c5400a379146a601d9010e0`. Deep-sky categories follow its [type codes](https://github.com/ofrohn/d3-celestial/blob/7e720a3de062059d4c5400a379146a601d9010e0/data/readme.md), with local overrides for M24, M40, M73, Collinder 399, and NGC 2244 in `src/lib/sky/labels.ts`.
- About links the notices at `public/licenses/aladin-GPL-3.0.txt`, `public/licenses/aladin-LGPL-3.0.txt`, and `public/licenses/celestial-BSD-3-Clause.txt`. Keep these paths and the attribution when updating dependencies.
