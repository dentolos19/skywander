# Project Standards

## Python (pipeline/)

- Type hints on all function signatures.
- `ruff` for linting and formatting, included in the `dev` dependency group in `pyproject.toml`.
- All pipeline scripts use `pipeline/logger.py` — no bare `print()` for diagnostic output.
- Every script that writes files must create its output directory; never assume it exists.
- Thresholds (flagged_pct limit, NaN limit, wavelength tolerance) are named constants at the top of the file, not inline magic numbers.

## TypeScript (src/)

- `oxlint` + `oxfmt` — already configured in `package.json`.
- `tsc --noEmit` must pass before merge.
- All manifest field names use snake_case to match Python output exactly.

## Catalog Contract

- The database-derived manifest uses `/api/sky/frames/<dataset-uuid>` preview URLs. See ADR 0007.
- Catalog rows store private object keys. Upload all assets before publishing the row.
- `candidates` is an empty list for the October prototype. Do not fabricate detections.

## Git

- Branch names: `feature/<thing>`, `fix/<thing>`, `chore/<thing>`.
- Commit messages: imperative present tense ("Add FLAGS analysis", not "Added" or "Adding").
- `.tmp/` and `pipeline/data/*.fits` are gitignored — never commit them.
- `pipeline/data/inspection_result.json` is committed — it is the October 4 milestone record.

## SPHEREx FLAGS interpretation

- The FLAGS bitmask has two categories of bits (see SPHEREx Explanatory Supplement v2.0, Table 16):
  - **Quality-bad bits** (mask these): 0 TRANSIENT, 1 OVERFLOW, 2 SUR_ERROR, 6 NONFUNC, 7 DICHROIC, 9 MISSING_DATA, 10 HOT, 11 COLD, 14 PHANMISS, 15 NONLINEAR, 17 PERSIST, 19 OUTLIER, 20 CROSSTALK, 22 GHOST, 24 GHOST_EXT, 25 STREAK, 26 BLOOM, 27 SNOWBALL, 28 HALO, 29 SATELLITE_HALO
- **Keep bits** (not bad): 21 SOURCE (known stars/SSOs, normal at 30–40%), 12 FULLSAMPLE (informational), 23 GHOST_FPA (unused)
- Source: SPHEREx Explanatory Supplement v2.0, Table 16.
- Suitability check uses `quality_bad_pct` (bad bits only), threshold 10%. Total `flagged_pct` recorded for reference only.
- Caveat: BLOOM (26), SNOWBALL (27), HALO (28) only exist in pipeline ≥6.5.3 (data after 2025-12-15). Frames before that cutoff are under-flagged for these artifacts — note in manifest `quality_flags`.

## CI/CD

- TypeScript checks and the production build validate viewer changes.
- Deploy to Cloudflare Workers runs on `main` or manual dispatch and applies database migrations first.
- The dedicated Sky Pipeline workflow runs manually; enable its prepared weekly schedule after real-data rollout validation.
- Archive ingestion is independent of deployment. Transient pipeline failures fail ingestion and preserve published catalog rows.
