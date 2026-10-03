# Project Standards

## Python (pipeline/)

- Type hints on all function signatures.
- `ruff` for linting and formatting (add to `requirements.txt` for dev).
- All pipeline scripts use `pipeline/logger.py` — no bare `print()` for diagnostic output.
- Every script that writes files must create its output directory; never assume it exists.
- Thresholds (flagged_pct limit, NaN limit, wavelength tolerance) are named constants at the top of the file, not inline magic numbers.

## TypeScript (src/)

- `oxlint` + `oxfmt` — already configured in `package.json`.
- `tsc --noEmit` must pass before merge.
- All manifest field names use snake_case to match Python output exactly.

## Manifest contract

- `preview_url` must embed the frame `id` as a path component (e.g. `{r2_base}/{frame_id}/preview.png`). See ADR-0003.
- `Manifest.version` is managed by deployment code (Dennise), not the pipeline.
- `candidates` is an empty list for the October prototype. Do not fabricate detections.

## Git

- Branch names: `feature/<thing>`, `fix/<thing>`, `chore/<thing>`.
- Commit messages: imperative present tense ("Add FLAGS analysis", not "Added" or "Adding").
- `pipeline/logs/` and `pipeline/data/*.fits` are gitignored — never commit them.
- `pipeline/data/inspection_result.json` is committed — it is the October 4 milestone record.

## SPHEREx FLAGS interpretation

- The FLAGS bitmask has two categories of bits (see SPHEREx Explanatory Supplement v2.0, Table 16):
  - **Quality-bad bits** (0 TRANSIENT, 1 OVERFLOW, 2 SUR_ERROR, 6 NONFUNC, 9 MISSING_DATA, 10 HOT, 11 COLD, 15 NONLINEAR) — indicate genuinely unusable pixels.
  - **SOURCE (bit 21)** — pixel overlaps a known cataloged star/galaxy, masked for photometry. This is normal and expected at 30–40% in typical SPHEREx fields. It does not indicate bad data.
- Suitability check uses `quality_bad_pct` (quality-bad bits only), threshold 5%. Total `flagged_pct` is recorded for reference only.
- Do not reject frames for high `flagged_pct` alone — always check `quality_bad_pct`.

## CI/CD

- Python validate + test and TypeScript validate + build run on every push.
- Deploy to Cloudflare Workers runs only on `main`.
- The full FITS inspection (`inspect_fits.py`) is not run in CI — it downloads 71MB files from IRSA and must be run locally.
- Pipeline CI failures do not block TypeScript deploy.
