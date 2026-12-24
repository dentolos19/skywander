# Local Development

This guide covers local setup, the data layer, the backend, and checks. Product behavior is in [`PRODUCT.md`](../../PRODUCT.md), and detailed contracts are in the [feature specifications](../references/specifications.md).

## Setup

Follow the [README Setup](../../README.md#setup) for prerequisites and the first run. Python uses the version in [`.python-version`](../../.python-version).

- `just start` runs `alchemy dev` from [`alchemy.run.ts`](../../alchemy.run.ts). D1, R2, the Durable Objects, and the backend container run on this machine, and the stage's state stays in `.alchemy/`. Nothing is created in Cloudflare.
- The local D1 database applies every migration in `migrations/` when `just start` begins. Local data persists between runs.
- Local development has no cron. To build the observation index, trigger the scheduled handler while `just start` runs: `curl http://localhost:3000/cdn-cgi/handler/scheduled`. Repeat it to resume from the saved checkpoint.

## Secrets

`just start` needs no secrets: Alchemy generates `ADDRESS_KEY` in the local state. See [ADR 0117](../decisions/0117-no-infisical.md).

The Worker and the container hold no data credentials. D1 and R2 are bindings, and the container reaches them through the [data bridge](#data-bridge).

## Database

- Define tables in `src/lib/database/schema.ts`, then run `bun x drizzle-kit generate` to write a SQL migration to `migrations/`. Alchemy applies pending migrations on the next `just start` or `just deploy`.
- D1 is SQLite. Follow the SQLite conventions in the [Engineering Standards](../references/standards.md#d1-and-sqlite): lowercase text UUIDs, ISO 8601 timestamps with milliseconds, JSON stored as text, and lists bound as one JSON value for `json_each(?)`.
- D1 has no interactive transactions or row locks. Write related statements as one batch, claim work with one conditional `UPDATE ... RETURNING`, and serialize with a lease row in `atlas_locks`.
- `Database` in `src/lib/database/database.server.ts` provides the Drizzle connection to `env.DATABASE` as an Effect service. `query(statement, schema)` validates rows with Effect Schema.
- TypeScript tests run against an in-memory `bun:sqlite` database with the migrations applied, and Python tests against an in-memory SQLite database, so neither needs `just start`.

## Data Bridge

The Python container cannot use Worker bindings, so it reaches D1 and R2 through the Worker. When the container starts, `Backend` in [`backend.server.ts`](../../src/lib/atlas/backend.server.ts) intercepts its requests to `http://192.0.2.1`, the `SKYWANDER_DATA_URL` it receives, and hands them to the `DataBridge` entrypoint, which serves them with `env.DATABASE` and `env.BUCKET`. The address is reserved for documentation, so the requests never reach a real host. Python runs only inside the container; there is no host data route.

| Request                        | Body                                                | Response                                                                                  |
| ------------------------------ | --------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `POST /query`                  | `{"sql": "...", "params": [...]}`                   | `{"rows": [{...}], "changes": 0}`                                                         |
| `POST /batch`                  | `{"statements": [{"sql": "...", "params": [...]}]}` | `{"results": [{"rows": [...], "changes": 0}]}`, applied atomically                        |
| `GET /objects/<key>`           |                                                     | Object bytes with `ETag`, `Content-Type`, and `Content-Length`; `404` when missing        |
| `HEAD /objects/<key>`          |                                                     | The same headers                                                                          |
| `PUT /objects/<key>`           | Object bytes with `Content-Type`                    | `{"etag": "..."}`                                                                         |
| `DELETE /objects/<key>`        |                                                     | `204`                                                                                     |
| `GET /objects?prefix=&cursor=` |                                                     | `{"objects": [{"key", "size", "etag", "uploaded"}], "cursor": "...", "truncated": false}` |

Parameters are JSON values: strings, numbers, `null`, and booleans (bound as `0` and `1`). Errors return a non-2xx status with `{"error": "..."}`. `src/backend/database.py` and the `Storage` client in `src/backend/publish.py` speak this protocol. The public SPHEREx archive (`nasa-irsa-spherex`) is still read anonymously over S3.

## Backend

- The app wakes the backend container when a region or product request is queued, and the container drains the queue. See [backend operations](../../src/backend/README.md).
- The scheduled handler starts a bounded observation metadata batch in the container. See [index operations](../../src/backend/README.md#observation-metadata-index).
- The trusted development build bypasses the rolling admission and wake quotas. Per-request source, byte, time, and attempt limits still apply.
- After changing Python code or `src/backend/processing-version.json`, restart `just start` so the development container image is rebuilt. Frontend hot reload alone can leave an older Python image running.
- Requests recorded under an older scientific version cannot Retry or Refresh. Create a new request from Regions → New Region → Load Region; cached generations stay readable.
- Source cutouts can persist in `.tmp/atlas-cache/` with verified hashes and a 2 GiB least-recently-used limit.

### Brightness Without Local Containers

Brightness uses the backend container by default. On systems without Docker, start `uv run --locked python src/backend/spectrum_server.py 8765`, then set `VITE_SPECTRUM_PORT=8765` in the shell or `.env` before `just start`. This fallback is development-only. It uses live IRSA discovery only, because host Python has no data bridge for the observation index fallback.

### Gateway Certificates

If local network inspection requires an extra trusted gateway CA, place its public PEM at the ignored path `.tmp/gateway-local-ca.crt` before `just start`. `alchemy.run.ts` forwards it to the local container as `ATLAS_DEV_CA_PEM`; deployed stages never read it, and Docker excludes the file. See [ADR 0045](../decisions/0045-development-container-ca.md).

## Checks

- `just check` runs lint fixes, formatting, and type checks for TypeScript (`bun lint --fix`, `bun fmt`, `bun check --no-script`) and Python (`ruff check --fix`, `ruff format`, `ty check`). It can rewrite files.
- `just test` runs the TypeScript suites in `tests/*.test.ts` and the Python and synthetic FITS tests in `tests/test_*.py`.
- Shared test doubles, fixtures, and the candidate evaluation code live in `tests/helpers/`. `bunfig.toml` preloads `workers.ts` from there, which stands in for the Worker runtime.
- `just secure` runs the [security checks](security-checks.md).
- The [Quality Gate](../../.github/workflows/test.yml) runs `just check` and `just test` on pull requests and before every deployment.

## Image Cache

All application images use the shared `images` Cloudflare Cache API namespace through `cachedImage`. Responses carry `X-Image-Cache: HIT`, `MISS`, or `BYPASS`. To inspect the server cache without browser caching, run this twice against the local app:

```sh
curl -sS -D - -o /dev/null -w 'Total: %{time_total}s\n' \
  http://localhost:3000/api/sky/previews/v2/101.2872_-16.7161_2.jpg
```

Rendering changes must bump the route version while keeping the `images` namespace. Changing only response headers does not invalidate images already held by browsers. See [ADR 0071](../decisions/0071-library-thumbnail-cache.md) and [ADR 0072](../decisions/0072-shared-image-cache.md).

## Guided Walkthroughs

- Lessons live in `src/lib/sky/explore-walkthrough.ts` and `src/lib/sky/spherex-walkthrough.ts`. `resolveStep` in `src/lib/sky/walkthrough.ts` chooses the step, and `src/components/sky-walkthrough.tsx` renders it.
- Steps target stable `data-walkthrough` attributes. When a feature or workflow changes, update its lesson steps, completion events, targets, and unavailable messages in the same change.
- Only the getting-started acknowledgment is stored in `localStorage`, as `skywander.walkthrough.v1` for Free Exploration and `skywander.walkthrough.v1.spherex` for SPHEREx Analysis. Clear them to see the first-visit card again.
- `openingCamera` in `src/lib/sky/map.ts` frames the first view around that card. When the card's size changes, check its constants and `tests/map.test.ts`.

## Candidate Accuracy Experiments

To repeat the detector study in the [accuracy research](../references/motion-candidate-accuracy.md), place a checksummed native-FITS manifest under `.tmp`, freeze cases with `uv run --locked python tests/benchmark_candidates.py --prepare .tmp/manifest.json .tmp/cases.json`, and run both detector versions on the same archive. Keep inputs and reports under `.tmp`, and do not commit raw images.

## Dependencies and Catalog Data

- Aladin Lite stays on stable 3.8.2 because its registry `latest` tag points to a beta. Drizzle uses the v1 release candidate and its migration format. shadcn/ui components use the `base-nova` style on Base UI; add primitives with `bunx --bun shadcn@latest add`.
- d3-celestial data is pinned to commit `7e720a3de062059d4c5400a379146a601d9010e0`. Deep-sky categories follow its [type codes](https://github.com/ofrohn/d3-celestial/blob/7e720a3de062059d4c5400a379146a601d9010e0/data/readme.md), with local overrides for M24, M40, M73, Collinder 399, and NGC 2244 in `src/lib/sky/labels.ts`.
- About links the notices at `public/licenses/aladin-GPL-3.0.txt`, `public/licenses/aladin-LGPL-3.0.txt`, and `public/licenses/celestial-BSD-3-Clause.txt`. Keep these paths and the attribution when updating dependencies.
