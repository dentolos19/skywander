# Local Development

Run `just compose` to start Postgres and the S3-compatible `storage` service. S3Mock creates the `main` bucket at startup. Run `just decompose` to stop them. `just start` starts the services before Vite.

Copy `.env.template` to `.env` for local connection settings. Postgres is available at `127.0.0.1:5433`, and the S3 API is at `http://127.0.0.1:9090`. S3Mock accepts the dummy credentials in `.env.template` and requires path-style S3 requests.

Define tables in `src/lib/database/schema.ts`, then run `bun run db:generate` to write SQL migrations to `migrations/`. Run `just migrate` to apply them to the local database. `getDatabase()` in `src/lib/database/database.server.ts` provides a Drizzle client for server code.

The default map uses Aladin Lite 3.8.2 and a static DSS2 Color reference background. It remains navigable with an empty catalog. Apply migrations, then run `just generate` to assess sources and build completed weekly mosaics for the configured 3° northern atlas. At least two completed weeks with accepted shared coverage are required for blink comparisons. Each run assesses at most 100 distinct source revisions; repeat runs until the desired weeks have no deferred inputs.

Discovery uses IRSA SIA, and FITS pixels come from anonymous public S3 reads. Configuration is in `scripts/config.toml`; use `--config .tmp/sky-smoke.toml` for a bounded complete-week bootstrap. `just generate` starts and stops the local services. Run `just start` afterward, or keep services up with `just compose` and run `uv run --env-file .env python scripts/run.py` directly. Downloads and temporary artifacts belong under `.tmp/`.

The three named regions are camera bookmarks in one sky map. Both atlas wavelength groups are available across that footprint. Camera movements update shareable URLs without reloading. The retained individual-observation pipeline runs with `--observations`; explicit `frameA`/`frameB` links and existing observation APIs continue to work.

Run `just pipeline-test` for synthetic FITS tests and `SKY_INTEGRATION=1 just pipeline-test` for local S3Mock/Postgres failure and publication checks. Run `bun test tests/sky.test.js` and `bun test tests/map.test.js` for legacy and map catalog checks. Use separate Bun invocations because both suites install database module mocks. Complete `just check` and `just build` before rollout. See [the pipeline documentation](../scripts/README.md) for products, source caching, interfaces, and rollout.

Source cutouts persist in `.tmp/sky-cache/` with verified hashes and a 2 GiB least recently used limit. Removing that directory forces downloads; complete discovery still runs every time to find late releases. Existing individual observations and their assets are retained during atlas rollout.
