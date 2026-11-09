# Project Standards

## Resumable generation contract

The November 3 ADRs [0031–0034](adr/0031-resumable-discovery.md) and [processing specification](specs.md#resumable-atlas-processing) supersede earlier automation and single-grid defaults below. Generation preserves active work, filters push triggers to relevant changes and dispatches per-workload catch-up; deployment keeps its own cancellation policy. Manual data refresh is required when no qualifying push occurs. No scheduled trigger is added.

Never certify partial/failed discovery as complete, persist a reference contribution before publication, expose private object keys in manifests, or delete older published revisions during expansion. Cache reuse has a 24-hour metadata freshness limit; source/reference checksums remain required. Aggregate layers inherit bounded processing geometry and exact per-cell evidence, with deterministic overlap precedence. Weekly rebuilds are explicit maintenance. Additive discovery migrations are required before generation.

## Python (scripts/)

- Type hints on all function signatures.
- `ruff` for linting and formatting, included in the `dev` dependency group in `pyproject.toml`.
- All pipeline scripts use `scripts/logger.py` — no bare `print()` for diagnostic output.
- Every script that writes files must create its output directory; never assume it exists.
- Thresholds (flagged_pct limit, NaN limit, wavelength tolerance) are named constants at the top of the file, not inline magic numbers.

## TypeScript (src/)

- `bun lint`, `bun fmt`, and `bun check --no-script` provide the TypeScript checks.
- `bun check --no-script` must pass before merge.
- All manifest field names use snake_case to match Python output exactly.
- Validate API parameters, catalog rows, and external JSON with Effect Schema. Scope database clients to a query/request and cancel browser Effects when their view closes or changes.

## Atlas naming

- Use `Atlas`/`atlas` for feature identifiers, components, internal modules, CSS classes, comments, and diagnostic messages. Frontend modules live in `src/lib/atlas/`, and components use the `atlas-` prefix.
- Preserve compatibility identifiers: `/api/sky/` route paths and generated route names, retained observation object keys under `sky/`, and historical migration fixtures and ADR names. Keep scientific terms such as deep-sky/full-sky and standard HiPS names `Allsky.png` and `moc_sky_fraction`.
- Pipeline work files use `.tmp/atlas-cache/` and `.tmp/atlas-summary.json`; integration tests use `ATLAS_INTEGRATION=1`. Custom cache keys use `v1-{group}-{dependencies}` with no spaces or dashes in the group. The cutout group is `cutouts`, with workload, run ID, and attempt suffixes; restore prefixes include the workload. This `v1-cutouts` namespace starts separately from prior cache entries. Old local cache directories are left untouched.

## Catalog Contract

- Map camera URLs accept horizontal `fov` values from 0.01° through 360° and `projection=AIT|SIN` (default `AIT`). Cap restored `fov` at the selected projection's maximum: 360° for `AIT`, 180° for `SIN`. Omitted camera values use the all-sky defaults. See [ADR 0028](adr/0028-all-sky-default-view.md) and [ADR 0030](adr/0030-selectable-map-projection.md).
- The database-derived manifest uses `/api/sky/frames/<dataset-uuid>` preview URLs. See the [observation catalog specification](specs.md#observation-catalog-and-source-contracts) for the contract and [ADR 0007](adr/0007-automated-sky-catalog.md) for its rationale.
- Catalog rows store private object keys. Upload all assets before publishing the row.
- Catalog tables use `atlas_`: `atlas_observations`, `atlas_sources`, `atlas_bookmarks`, `atlas_mosaics`, and `atlas_comparisons`. Retain prior migration history and use renames to preserve existing data. See [ADR 0014](adr/0014-atlas-table-names.md).
- Read and write version-rooted atlas assets exclusively in private Neon bucket `atlas`; use `main` for retained `sky/` assets. Atlas keys begin `<version>/`, with no redundant `atlas/` directory. Preserve app URLs and dataset identities. Never fall back between buckets. Missing assets, authentication, network, and service errors retain their existing behavior. Use path-style SigV4 requests. See [ADR 0016](adr/0016-strict-storage-buckets.md), [ADR 0017](adr/0017-root-atlas-keys.md), and [the storage contract](specs.md#atlas-storage-buckets).
- The retained manifest `candidates` stays an empty list. Automated candidates live in `atlas_candidates` and `/api/sky/candidates` ([ADR 0035](adr/0035-automated-candidate-detection.md), [ADR 0036](adr/0036-run-scoped-candidate-catalog.md)). Call them "Known object", "Unassociated candidate" or "Artifact suspect", never a discovery. Never insert candidates by hand or train a model on known objects or injected fakes.
- Candidate runs are written in one transaction per grid, and detection failures are counted as `candidates_failed`, never `failed`. `candidate_key` is a stable 16-hex ID; the evidence JSON uses snake_case and null instead of non-finite numbers.
- Moving-object frames store JPL predictions in `metadata.known_objects`. Present them as predicted positions of known objects, never as SPHEREx detections or candidates. A failed lookup leaves the frame unpublished. See [ADR 0022](adr/0022-moving-object-regions.md).
- Moving-object registration shifts share one anchor: translate reference contributions before combining them, record `anchor-coverage`, and reject comparison evidence marked `accepted-coverage` until reprocessed. Keep coverage-dependent retry state in `atlas_frame_retries` so waiting frames cannot monopolize capped runs. See [ADR 0024](adr/0024-anchor-relative-registration.md) and [ADR 0025](adr/0025-moving-frame-retries.md).
- The map uses immutable cumulative snapshots with per-pixel observation times, latest-valid replacement, and a daily cutoff slider. Never fill absent data with fabricated pixels or later observations. Retained weekly map comparisons use immutable IDs, private HiPS assets, shared masks, and recorded source evidence. Known-object labels and lookups are reference data, not SPHEREx detections.
- Keep `frameA`/`frameB` observation links and legacy `labels=objects`/`labels=other` links compatible when changing viewer contracts.
- Python publication holds session advisory locks through one direct database session. Keep idle sessions active; a lost session must fail the run without reconnecting and losing its locks.

## Git

- Branch names: `feature/<thing>`, `fix/<thing>`, `chore/<thing>`.
- Commit messages: imperative present tense ("Add FLAGS analysis", not "Added" or "Adding").
- Downloads, generated products, and logs belong under the gitignored `.tmp/` directory.

## SPHEREx FLAGS interpretation

- The FLAGS bitmask has two categories of bits (see SPHEREx Explanatory Supplement v2.0, Table 16):
  - **Quality-bad bits** (mask these): 0 TRANSIENT, 1 OVERFLOW, 2 SUR_ERROR, 6 NONFUNC, 7 DICHROIC, 9 MISSING_DATA, 10 HOT, 11 COLD, 14 PHANMISS, 15 NONLINEAR, 17 PERSIST, 19 OUTLIER, 20 CROSSTALK, 22 GHOST, 24 GHOST_EXT, 25 STREAK, 26 BLOOM, 27 SNOWBALL, 28 HALO, 29 SATELLITE_HALO
- **Keep bits** (not bad): 21 SOURCE (known stars/SSOs, normal at 30–40%), 12 FULLSAMPLE (informational), 23 GHOST_FPA (unused)
- Source: SPHEREx Explanatory Supplement v2.0, Table 16.
- Suitability check uses `quality_bad_pct` (bad bits only), threshold 10%. Total `flagged_pct` recorded for reference only.
- Moving-object regions keep 1 OVERFLOW and 19 OUTLIER, which SPHEREx sets on the cores of bright and moving sources. All other quality-bad bits stay masked. See [ADR 0022](adr/0022-moving-object-regions.md). Candidate detection reads these two bits from the stored source cutout, because aligned files keep only a validity mask, and treats overlap as a warning to review.
- Caveat: BLOOM (26), SNOWBALL (27), HALO (28) only exist in pipeline ≥6.5.3 (data after 2025-12-15). Frames before that cutoff are under-flagged for these artifacts — note in manifest `quality_flags`.

## CI/CD

- TypeScript checks and the production build validate viewer changes.
- `deploy.yml` runs `just deploy`, which migrates before uploading the Worker; `generate.yml` independently migrates and ingests. Both run on `main` pushes or their own manual dispatch, with no schedule or manual inputs. `just deploy` supplies the selected environment file to `cf deploy` as the Worker secret file; direct invocation also migrates and stops on migration failure. See [ADR 0023](adr/0023-separate-generation-workflow.md), [ADR 0026](adr/0026-cloudflare-cli.md), and [ADR 0027](adr/0027-migrate-before-deployment.md).
- Ingestion does not depend on deployment. It migrates before processing and runs `uv run --locked python scripts/run.py` with at most 100 new source revisions. Keep custom timeouts omitted per [ADR 0012](adr/0012-workflow-timeouts.md).
- Both jobs use `Production`. Runs are grouped by workflow and branch with `cancel-in-progress: true`; a newer run cancels active work in the same workflow and branch. Deployment and generation do not cancel one another. See [ADR 0021](adr/0021-branch-workflow-concurrency.md). Preserve upload-before-publication and resumable committed assessments. See [ADR 0019](adr/0019-replace-active-workflows.md). With the default pending queue, a newer pending run can replace an older pending run in its group. Give Cloudflare credentials only to deployment, and Actions write permission only to generation; both need Contents read permission. Cache Bun downloads by OS, architecture, and `bun.lock`, and retain uv dependency caching. Restore and save only public source cutouts and hashes in the source cache, with a unique snapshot per run attempt and an OS restore prefix.
- After a successful batch commits assessments and leaves deferred inputs, ingestion dispatches another run on the same branch using `GITHUB_TOKEN` with Actions write permission. Save the cache first. Canceled runs skip cache saving. Failure, cancellation, a drained backlog, or no progress stops catch-up; manual dispatch resumes from committed assessments. Follow [ADR 0011](adr/0011-automatic-pipeline-catch-up.md) and its [specification](specs.md#automatic-ingestion-catch-up).
- Job summaries distinguish new publications from total ready comparisons and list complete/pending weeks. A successful batch with deferred inputs does not establish viewer readiness.
- Catch-up dispatches `generate.yml` without inputs, preserving its branch. Transient pipeline failures fail generation and preserve published catalog rows. Deployment runs independently; incompatible schema changes still need coordinated rollout.
- Justfile Compose startup and teardown skip Docker when `CI=true`. Local `start`, `generate`, `migrate`, and `test` start Postgres and S3Mock; installation, builds, and lint/type checks do not require Compose.

## Documentation and decisions

Update docs and specs with behavior, contract, configuration, and workflow changes during the task. Follow [the ADR guide](adr/README.md) for significant architecture decisions. Keep validation notes dated and distinguish local results from production rollout.
