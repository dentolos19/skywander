# Local Development

Run `just compose` to start Postgres and the S3-compatible `storage` service. S3Mock creates the `main` bucket at startup. Run `just decompose` to stop them. `just start` starts the services before Vite.

Copy `.env.template` to `.env` for local connection settings. Postgres is available at `127.0.0.1:5433`, and the S3 API is at `http://127.0.0.1:9090`. S3Mock accepts the dummy credentials in `.env.template` and requires path-style S3 requests.

Define tables in `src/lib/database/schema.ts`, then run `bun run db:generate` to write SQL migrations to `migrations/`. Run `just migrate` to apply them to the local database. `getDatabase()` in `src/lib/database/database.server.ts` provides a Drizzle client for server code.

Sky Viewer requires the migrated `sky` table and at least two published observation times in a compatible group. Run `just install` and `just generate` to discover configured QR3 products and publish to local storage/Postgres. Discovery uses IRSA SIA; source pixels come directly from anonymous public S3 reads and are cropped locally. Configuration is in `pipeline/config.toml`; a bounded test can use `just generate --config .tmp/sky-smoke.toml`. Generation starts and stops the local services. Run `just start` afterward to reopen the viewer with its database and storage available. Until archive downloads produce accepted observations, the viewer displays an explicit unavailable state.

Run `just pipeline-test` for synthetic FITS tests and `SKY_INTEGRATION=1 just pipeline-test` for local S3Mock/Postgres integration. Run `bun test tests/sky.test.js` for catalog/selection checks. The integration suite uses a temporary table and removes its storage fixtures. See [the pipeline documentation](../pipeline/README.md) for the catalog API and rollout details.

Three northern deep fields are configured: North Ecliptic Pole, Northern Deep Field West, and Northern Deep Field East. Published fields appear automatically in the region selector. Source cutouts persist in `.tmp/sky-cache/`, with verified content hashes and a 2 GiB least recently used size limit. Removing that directory forces fresh downloads; discovery still runs every time to find late releases.
