# Project Standards

## Python (scripts/)

- Type hints on all function signatures.
- `ruff` for linting and formatting, included in the `dev` dependency group in `pyproject.toml`.
- All pipeline scripts use `scripts/logger.py` — no bare `print()` for diagnostic output.
- Every script that writes files must create its output directory; never assume it exists.
- Thresholds (flagged_pct limit, NaN limit, wavelength tolerance) are named constants at the top of the file, not inline magic numbers.

## TypeScript (src/)

- `oxlint` + `oxfmt` — already configured in `package.json`.
- `tsc --noEmit` must pass before merge.
- All manifest field names use snake_case to match Python output exactly.
- Validate API parameters, catalog rows, and external JSON with Effect Schema. Scope database clients to a query/request and cancel browser Effects when their view closes or changes.

## Catalog Contract

- The database-derived manifest uses `/api/sky/frames/<dataset-uuid>` preview URLs. See the [observation catalog specification](specs.md#observation-catalog-and-source-contracts) for the contract and [ADR 0007](adr/0007-automated-sky-catalog.md) for its rationale.
- Catalog rows store private object keys. Upload all assets before publishing the row.
- `candidates` is an empty list for the October prototype. Do not fabricate detections.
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
- Caveat: BLOOM (26), SNOWBALL (27), HALO (28) only exist in pipeline ≥6.5.3 (data after 2025-12-15). Frames before that cutoff are under-flagged for these artifacts — note in manifest `quality_flags`.

## CI/CD

- TypeScript checks and the production build validate viewer changes.
- Deploy to Cloudflare Workers runs on `main` or manual dispatch. `just deploy` uploads all five server settings as secrets before deploying; the workflow applies database migrations afterward. Direct `just deploy` does not migrate.
- The dedicated Sky Pipeline workflow starts manually and Monday at 00:00 UTC, 08:00 Singapore time. It applies migrations before ingestion and runs `uv run --locked python scripts/run.py`, with at most 100 new source revisions per run and a 60-minute job timeout.
- Ingestion uses the `Production` environment and serializes all branches in one workflow concurrency group without canceling active publication. Deployment retains cancellation per workflow/branch. Restore and save only public source cutouts and hashes in the runner cache.
- After a successful batch commits assessments and leaves deferred inputs, ingestion dispatches another run on the same branch using `GITHUB_TOKEN` with Actions write permission. Save the cache first. Failure, cancellation, a drained backlog, or no progress stops catch-up; manual dispatch resumes from committed assessments. Follow [ADR 0011](adr/0011-automatic-pipeline-catch-up.md) and its [specification](specs.md#automatic-ingestion-catch-up).
- Job summaries distinguish new publications from total ready comparisons and list complete/pending weeks. A successful batch with deferred inputs does not establish viewer readiness.
- Archive ingestion is independent of deployment. Transient pipeline failures fail ingestion and preserve published catalog rows.

## Documentation and decisions

Update docs and specs with behavior, contract, configuration, and workflow changes during the task. Follow [the ADR guide](adr/README.md) for significant architecture decisions. Keep validation notes dated and distinguish local results from production rollout.
