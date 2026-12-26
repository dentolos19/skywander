# Local Development

`just start` runs the Worker, D1, R2, and the backend container on this machine and creates nothing in Cloudflare. It needs Docker but no secrets. Delete `.alchemy/` to start again with an empty database and bucket.

Development skips the public request quotas. The source, byte, time, and attempt limits of each request still apply.

## Database

- After changing [`schema.ts`](../../src/lib/database/schema.ts), run `bun x drizzle-kit generate --name <change>`. The migration applies on the next `just start` or deployment. Never edit one that has been deployed.
- Follow the [D1 and SQLite rules](../references/standards.md#d1-and-sqlite), which cover formats, batches, and leases.
- Tests run against an in-memory SQLite database, so they need no services.

## Data Bridge

The container cannot use Worker bindings. When it starts, `Observatory` in [`backend.server.ts`](../../src/lib/atlas/backend.server.ts) intercepts its requests to `http://192.0.2.1`, an address reserved for documentation, and hands them to the `DataBridge` entrypoint. The requests never reach a real host, and there is no public data route. [`database.py`](../../src/backend/database.py) and the `Storage` client in [`publish.py`](../../src/backend/publish.py) speak this protocol:

| Request                        | Body                                                | Response                                                                                  |
| ------------------------------ | --------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `POST /query`                  | `{"sql": "...", "params": [...]}`                   | `{"rows": [{...}], "changes": 0}`                                                         |
| `POST /batch`                  | `{"statements": [{"sql": "...", "params": [...]}]}` | `{"results": [{"rows": [...], "changes": 0}]}`, applied atomically                        |
| `GET` or `HEAD /objects/<key>` |                                                     | The object with its `ETag`, or `404`                                                      |
| `PUT /objects/<key>`           | Object bytes with `Content-Type`                    | `{"etag": "..."}`                                                                         |
| `DELETE /objects/<key>`        |                                                     | `204`                                                                                     |
| `GET /objects?prefix=&cursor=` |                                                     | `{"objects": [{"key", "size", "etag", "uploaded"}], "cursor": "...", "truncated": false}` |

An error has a non-2xx status and `{"error": "..."}`.

## Backend

- After changing Python code or `processing-version.json`, restart `just start` to rebuild the container image. Hot reload alone leaves the old one running.
- There is no cron locally. Run `curl http://localhost:3000/cdn-cgi/handler/scheduled` to index one batch of observations, and repeat it to continue.
- **Without Docker**: Brightness can run on its own. Start `uv run --locked python src/backend/spectrum_server.py 8765`, then set `VITE_SPECTRUM_PORT=8765` before `just start`. It uses live IRSA only.
- **Network Inspection**: If your network re-signs TLS, put its public certificate at `.tmp/gateway-local-ca.crt` before `just start`. Only local containers receive it. See [ADR 0045](../decisions/0045-development-container-ca.md).

## Tests

- [`tests/helpers/workers.ts`](../../tests/helpers/workers.ts) stands in for the Worker runtime and is loaded before every TypeScript test.
- To repeat the [detector study](../references/motion-candidate-accuracy.md), put a checksummed manifest of FITS files under `.tmp/`, freeze the cases with `uv run --locked python tests/benchmark_candidates.py --prepare .tmp/manifest.json .tmp/cases.json`, and run both detector versions on them. Do not commit raw images.

## Viewer

- Image responses carry `X-Image-Cache` with `HIT`, `MISS`, or `BYPASS`. Use `curl -D -` to see it without the browser's own cache.
- When a feature changes, update its walkthrough lesson in the same change: the `data-walkthrough` targets, completion events, and unavailable messages. Clear `skywander.walkthrough.v1` and `skywander.walkthrough.v1.spherex` in `localStorage` to see the first-visit cards again.
- `openingCamera` in [`map.ts`](../../src/lib/sky/map.ts) frames the first view around that card, so check it when the card's size changes.

## Pinned Dependencies

- Aladin Lite stays on 3.8.2, because its `latest` tag points to a beta. The viewer also works around two faults of that version, its context menu and its opaque color maps.
- Drizzle uses the v1 release candidate and its migration format.
- The sky catalog comes from d3-celestial at commit `7e720a3de062059d4c5400a379146a601d9010e0`. Deep-sky categories follow its [type codes](https://github.com/ofrohn/d3-celestial/blob/7e720a3de062059d4c5400a379146a601d9010e0/data/readme.md), with corrections for M24, M40, M73, Collinder 399, and NGC 2244 in [`labels.ts`](../../src/lib/sky/labels.ts).
- About links to the license files in `public/licenses/`. Keep their paths and the attribution.
