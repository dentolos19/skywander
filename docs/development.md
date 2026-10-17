# Local Development

```sh
cp .env.template .env
just install
just compose
just migrate
just start
```

Run `just compose` to start Postgres and the S3-compatible `storage` service. S3Mock creates the `atlas` and `main` buckets at startup. Running this command after updating Compose recreates the service with both buckets and retains the existing storage volume. Run `just decompose` to stop them. `just start`, `just generate`, `just migrate`, and `just test` start the services before their work. When `CI=true`, Compose startup and teardown skip Docker and commands use their configured endpoints. Builds, dependency installation, and lint/type checks do not start services.

Copy `.env.template` to `.env` for local connection settings. Postgres is available at `127.0.0.1:5433`, and the S3 API is at `http://127.0.0.1:9090`. S3Mock accepts the dummy credentials in `.env.template` and requires path-style S3 requests.

Atlas reads and writes use bucket `atlas`; individual observations use `main`. Object keys retain their `atlas/` and `sky/` prefixes. Neither the pipeline nor app tries another bucket if an asset is missing. Production uses private Neon buckets with the existing AWS settings. No schema migration or new secret is required for strict routing. See [the storage contract](specs.md#atlas-storage-buckets).

Define tables in `src/lib/database/schema.ts`, then run `bun run db:generate` to write SQL migrations to `migrations/`. Run `just migrate` to apply them to the local database. `Database` in `src/lib/database/database.server.ts` provides the Drizzle connection through an Effect service. `query(statement, schema)` closes each connection on success, failure, or interruption and validates returned rows with Effect Schema.

Catalog tables are `atlas_observations`, `atlas_sources`, `atlas_bookmarks`, `atlas_mosaics`, and `atlas_comparisons`. The October 17 rename migration preserves existing data and relationships; run `just migrate` before starting this code against an older local database. `atlas_observations` includes published and rejected individual observations. `/api/sky/` URLs and existing storage keys remain unchanged. Production requires a coordinated migration/deployment window with ingestion paused, because earlier versions query the former names. See [ADR 0014](adr/0014-atlas-table-names.md).

The TypeScript application uses Effect 4. API routes run catalog and storage Effects through `skyRuntime`; React hooks cancel their Effects on cleanup. Browser requests use Effect HttpClient, and request parameters, database rows, and JSON responses use Effect Schema. Python processing remains in the existing scientific stack. Read `node_modules/effect/AGENTS.md` before changing Effect code.

Atlas Viewer uses Aladin Lite 3.8.2 and a static DSS2 Color reference background for its default map. It remains navigable with an empty catalog. The retained observation-pair component is `AtlasViewer` in `src/components/atlas-viewer.tsx`. Apply migrations, then run `just generate` to assess sources and build completed weekly mosaics for the configured 3° northern atlas. At least two completed weeks with accepted shared coverage are required for blink comparisons. Each run assesses at most 100 distinct source revisions; repeat runs until the desired weeks have no deferred inputs.

Discovery uses IRSA SIA, and FITS pixels come from anonymous public S3 reads. Configuration is in `scripts/config.toml`; use `--config .tmp/sky-smoke.toml` for a bounded complete-week bootstrap. `just generate` starts and stops the local services. Run `just start` afterward, or keep services up with `just compose` and run `uv run --env-file .env python scripts/run.py` directly. Downloads and temporary artifacts belong under `.tmp/`.

The three named regions are camera bookmarks in one sky map. Both atlas wavelength groups are available across that footprint. Camera movements update shareable URLs without reloading. The retained individual-observation pipeline runs with `--observations`; explicit `frameA`/`frameB` links and existing observation APIs continue to work.

## Viewer controls

The main menu switches between Free Exploration, the default, and SPHEREx Analysis without moving the camera. Exploration hides weekly imagery and analysis controls and skips or cancels catalog/comparison requests. Returning to analysis retains the selected pair and pauses blinking. The fixed DSS2 Color background is configured in code; the wavelength selector changes only the SPHEREx comparison.

Search sits beside the menu. Layers sits at the bottom-left and opens upward. Analysis appears beside Layers only in SPHEREx Analysis, opening a panel for Region, Wavelength, and Period. The previous selection row below search is removed. Regions are camera bookmarks that preserve the current comparison and wavelength. Identify Object shares the display button group with grid and, in analysis mode, comparison info. Reset and zoom sit at the bottom-right, with the analysis timeline above them on mobile.

Coverage outlines are read-only light-blue boundaries of shared comparison coverage. They do not select, highlight, or change the cursor on hover. The native reticle and corner logo are hidden. About opens a separate dialog with competition and app information, source credits, and links. The comparison evidence panel uses shadcn Scroll Area and includes Aladin license/source links.

Map URLs store `mode`, `comparison`, `freq`, `ra`, `dec`, `fov`, and `labels`. They restore the exact published comparison, camera, and enabled label categories. Search markers, open object details, and grid visibility are temporary UI state. Explicit `frameA`/`frameB` links retain the individual-observation viewer.

## Search and object details

Search shows up to eight matching catalog suggestions as you type. Each suggestion identifies its category. Select with a click or tap, or use the arrow keys and Enter; Escape closes suggestions. Names, Messier and NGC identifiers, and constellation abbreviations are matched without case, accent, or catalog-spacing differences. Suggestions use bundled coordinates and remain available regardless of visible layers. Submitting another name retains the CDS Sesame lookup.

Full constellation names and three-letter IAU abbreviations resolve locally from the bundled catalog. Searches center and frame the constellation figure without changing label visibility. Both displayed Serpens regions and the alternate Corona Austrina spelling are accepted. Identify Object queries the nearest SIMBAD catalog object within 15 screen pixels, capped at 1°, and shows its name, type, ICRS coordinates, and source link. Click a position or press Enter to identify the map center; Escape cancels lookup and closes the object panel. Click or tap a visible map label to open details without moving the camera. Hit targets cover the label text, exclude hidden and overlapping labels, and ignore pan and pinch gestures. The Identify Object tool retains priority while active. Catalog identification is reference information, not a detection in the weekly images.

Object details use a themed, scrollable place panel on desktop and a bottom panel on mobile. The title and close control remain visible while scrolling. Wikipedia summaries and up to four article images load on demand with source links, captions, and gallery controls. Astronomy articles are selected by catalog identifier or constellation/star title; disambiguation and unrelated articles are omitted. Requests are schema-validated, omit trace headers for CORS, time out, and abort when the object changes or closes. Missing descriptions, galleries, or broken images leave the catalog facts usable. Facts include catalog ID or IAU abbreviation, apparent magnitude when available, and sky coordinates.

## Label layers

The custom Layers menu toggles Stars, Galaxies, Nebulae, Star Clusters, Supernova Remnants, Asterisms, Star Clouds, Double Stars, and Constellations independently or together. Clusters include open and globular clusters; nebulae include star-forming regions, emission, reflection, and planetary nebulae. Legacy `labels=other` links enable all six former Other Celestial Objects categories; `labels=objects` enables those categories plus galaxies. New links store each category separately; `labels=` hides all. The Constellations option controls both names and lines connecting their stars. Visibility is stored in the shareable `labels` URL parameter. Bundled d3-celestial data at commit `7e720a3de062059d4c5400a379146a601d9010e0` covers named stars through magnitude 6, the Messier catalog, additional bright objects, and all 88 constellations. Serpens has separate Caput and Cauda label positions. Labels follow the camera and omit overlapping names. Constellation and deep-sky labels take priority over stars, with brighter objects appearing first within each category. The lines show constellation figures rather than official region boundaries. The BSD notice is available in `public/licenses/celestial-BSD-3-Clause.txt`.

## Checks and deployment

Run `just test` for the TypeScript and synthetic FITS tests, or `SKY_INTEGRATION=1 just test` for local S3Mock/Postgres failure and publication checks. `bun run test` runs the TypeScript suites together using a shared test Database layer, including resource cleanup, cancellation, HTTP response validation, and error handling. Complete `just check` and `just build` before rollout. Both `just check` and `bun run check` can rewrite files. See [the pipeline documentation](../scripts/README.md) for products, source caching, interfaces, and rollout.

October 17, 2026 local validation of the bucket split passed 75 viewer tests, 44 Python tests with Postgres/S3Mock integration enabled, Python lint/type checks, TypeScript checks, and the production build. Tests verified new atlas uploads, legacy fallback, and publication failure recovery. Neon confirmed both production buckets are private; production asset copying and deployment were not performed. Existing render-purity, bundle-size, and CSS sourcemap warnings remain.

The subsequent October 17 table rename was applied locally. Full-row checksums stayed unchanged for 381 observations, 1,193 source assessments, three bookmarks, four mosaics, and four comparisons. The isolated migration test also preserved table, constraint, and index identities and comparison joins. All 75 viewer tests and 45 Python tests passed with integration enabled, along with lint/type checks and the production build. The production database was not migrated or deployed.

October 17 workflow consolidation checks passed 75 viewer tests, 46 Python tests with local integration enabled, Python lint/type checks, and Justfile formatting. Stub-command checks covered 18 combinations of local/CI settings and service-dependent recipes. The concurrent contrast commit's brightness assertion now matches its 2/98 percentile limits. Actionlint 1.7.12 passed with only its unsupported `queue` diagnostic excluded; that option was checked against [GitHub's current syntax documentation](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#example-queueing-multiple-pending-runs). The combined workflow has not been run on GitHub.

The user-requested October 17 production reset subsequently cleared all application rows and visible objects from both Neon buckets, preserving schema, migration history, and bucket definitions. See [the reset record](../scripts/README.md#automation-and-rollout). Local strict-routing validation passed 75 viewer tests, 46 Python tests with integration enabled, lint/type checks, and the production build. An atlas object present only in `main` now fails as missing. The strict-routing code was not deployed during the reset.

`just deploy` requires production values for `DATABASE_URL`, `AWS_ENDPOINT_URL_S3`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, and `AWS_REGION`, plus Cloudflare account/API credentials. It uploads all five server settings using `wrangler secret bulk`, then deploys. `.github/workflows/deploy.yml` has separate `deploy` and `generate` jobs using `Production` secrets. Pushes to `main` and normal manual runs deploy, migrate, then ingest. Monday at 08:00 Singapore time and manual `pipeline_only=true` runs skip deployment and run ingestion, including migrations. Failed deployment prevents ingestion. Direct `just deploy` does not migrate or ingest; use `just migrate` explicitly when deploying outside the workflow.

Source cutouts persist in `.tmp/sky-cache/` with verified hashes and a 2 GiB least recently used limit. Removing that directory forces downloads; complete discovery still runs every time to find late releases. Existing individual observations and their assets are retained during atlas rollout.

The combined workflow automatically starts another pipeline-only run when a successful batch leaves a source backlog. Each run assesses at most 100 new revisions. Inspect the GitHub job summary's `weeks_pending` and `comparisons_ready`; a green batch with zero ready comparisons cannot supply analysis layers. All release runs share the former `Sky Pipeline` publication queue with active cancellation disabled and multiple pending runs allowed. Cancel active and queued ingestion to stop catch-up, or dispatch a new pipeline-only run to resume after failure. Local runs write `.tmp/sky-summary.json` and do not dispatch CI. See [catch-up operations](../scripts/README.md#automation-and-rollout).

Deep-sky categories follow the [pinned catalog type codes](https://github.com/ofrohn/d3-celestial/blob/7e720a3de062059d4c5400a379146a601d9010e0/data/readme.md). Position-only entries are classified as M24 (star cloud), M40 (double star), and M73 (asterism). Coathanger / Cr 399 is classified as an [asterism](https://science.nasa.gov/image-article/apod-2015-august-26-collinder-399-the-coat-hanger/) rather than the upstream cluster designation. NGC 2244, labeled Rosette Nebula in the source, remains in Star Clusters because that catalog ID refers to the [cluster inside the nebula](https://science.nasa.gov/photojournal/wise-captures-the-unicorns-rose/).

## Dependency Maintenance

The October 15, 2026 update uses TanStack Start 1.169.2, Router 1.170.44, React 19.3.1, Vite 8.3.4, TypeScript 7.0.2, and Effect 4.0.4. Aladin Lite remains on stable 3.8.2 because its registry `latest` tag points to a beta. Drizzle retains the existing v1 release candidate and migration format. No database migration is required for this dependency update.
