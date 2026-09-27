# Local Development

Run `just compose` to start Postgres and the S3-compatible `storage` service. S3Mock creates the `main` bucket at startup. Run `just decompose` to stop them. `just start` starts the services before Vite.

Copy `.env.template` to `.env` for local connection settings. Postgres is available at `127.0.0.1:5433`, and the S3 API is at `http://127.0.0.1:9090`. S3Mock accepts the dummy credentials in `.env.template` and requires path-style S3 requests.

Define tables in `src/lib/database/schema.ts`, then run `just generate` to write SQL migrations to `migrations/`. Run `just migrate` to apply them to the local database. `getDatabase()` in `src/lib/database/database.server.ts` provides a Drizzle client for server code.
