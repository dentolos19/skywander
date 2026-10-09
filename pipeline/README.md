# Automated Sky Dataset Pipeline

The Python pipeline discovers SPHEREx QR3 products for developer-configured sky regions, validates and aligns each observation, uploads its source FITS, aligned FITS, and preview PNG to private S3-compatible storage, and publishes metadata to Postgres `sky`. Sky Viewer queries that catalog and loads two selected previews through the app.

## Configuration

Edit `pipeline/config.toml`. Three fields are configured in the northern deep survey, each with a 0.3° square field, 6.2 arcseconds per output pixel, collection `spherex_qr3_deep`, and observations from August 1, 2025. The two additional fields are separate patches near the North Ecliptic Pole.

| Region                   | ICRS RA | ICRS Dec | Wavelength Group | Accepted Center Wavelengths |
| ------------------------ | ------- | -------- | ---------------- | --------------------------- |
| North Ecliptic Pole      | 270°    | 66.5607° | `0.910um`        | 0.9075–0.9125 µm.           |
| Northern Deep Field West | 269.5°  | 66.7°    | `0.910um`        | 0.9075–0.9125 µm.           |
| Northern Deep Field East | 270.5°  | 66.4°    | `0.931um`        | 0.9285–0.9335 µm.           |

The east field uses a different band because native spectral calibration changes with position on the detector. Comparisons remain within each field and wavelength group.

Each region defines a unique path-safe ID, name, coordinates, field size, pixel scale, QR3 collection, dates, and wavelength groups. Dates are unquoted TOML dates. An explicit end date includes that entire UTC day; an omitted end date uses the run time. Groups may span at most 0.005 µm. Output dimensions must be between 8 and 2048 pixels per side. `max_products` limits each run to at most 100 new source products, oldest first.

Geometry, collection, wavelength settings, quality/registration thresholds, and the pipeline version define a compatible grid fingerprint. Dates and display names do not change that identity. Increment `PIPELINE_VERSION` in `pipeline/config.py` when changing processing algorithms; existing published versions remain available.

## Processing And Publication

```text
Configured Regions → Monthly IRSA SIA Queries → New Source Revisions
    → Anonymous Public S3 Sections → Local FITS Cutouts And Calibration Checks
    → Fixed TAN Grid → Registration Check → Shared Linear Previews
    → Private S3 Objects → Postgres Catalog → Selected Viewer Pair
```

1. **Discover**: Search the entire configured history on every run to find late archive releases. Query spatial coverage, collection, wavelength, and observation time in monthly windows. Split overflowing windows recursively; errors or unresolved overflow fail explicitly. Preserve source product IDs, detector identities, observation IDs, processing revisions, coverage, and returned SIA metadata. Previously published or rejected revisions are skipped.
2. **Download**: Validate SIA `cloud_access` against the source archive path, allowing only `nasa-irsa-spherex` in `us-east-1` under `qr3/level2/`. Read anonymously from the fixed public AWS endpoint, independently of private storage credentials. Astropy reads FITS sections through S3 byte-range requests, cropping a bounding rectangle around the rotated output field with interpolation neighbors. Preserve every extension and calibration table, and slice both celestial and native spectral WCS. Check the center wavelength before reading image pixels. The IRSA cutout service is no longer used; SIA still supplies discovery metadata. TLS verification, bounded timeouts, three transient-failure attempts, and a 200 MiB source/cutout size limit remain. Downloads, intermediates, and logs live under `.tmp/`. Partial reads can transfer more than the final cutout because of FITS layout and caching; see [Astropy's cloud FITS documentation](https://docs.astropy.org/en/stable/io/fits/usage/cloud.html).
3. **Validate**: Require an exact observation timestamp, calibrated image units, celestial WCS, native spectral WCS, and readable integer quality flags. Astropy evaluates the `W` spectral WCS and its QR3 control-point tables. Exclude celestial SIP distortion from the spectral WCS before construction, as explained in [IRSA's spectral WCS tutorial](https://caltech-ipac.github.io/irsa-tutorials/spherex-intro/#id-8b-spectral-wcs); retain it for spatial coordinates. Reject more than 10% missing or quality-bad pixels in the cutout, excluding informational `SOURCE` flags. Mask unusable pixels before reprojection and require at least 90% valid output coverage.
4. **Align**: Reproject onto a fixed TAN grid with north up and east left. Use normalized bilinear interpolation of valid pixels, and propagate the source validity mask by nearest-neighbor projection. Invalid pixels remain transparent; their missing values do not spread to otherwise valid neighbors. The first published observation persists as the registration reference. Subpixel phase correlation must be measurable, have at least 90% common valid coverage, and show at most 0.5 output pixels of residual shift. An unmeasurable or unsuitable observation gets a rejected catalog row with its reason and no viewer assets.
5. **Render**: Derive shared linear brightness limits from the first accepted batch's first and 99th percentiles. Persist them with the reference and reuse them for subsequent runs. PNGs contain grayscale pixels and transparent invalid areas. Aligned FITS contain `IMAGE` in MJy/sr, `VALID`, `WAVELENGTH`, `BANDWIDTH`, and output WCS; the original multi-extension source is preserved separately.
6. **Publish**: Acquire a Postgres advisory lock per compatible region/wavelength group. Upload all three products before a parameterized catalog insert/upsert. Transient failures remain retryable and fail the job. Failed replacements preserve previous published rows. Rejected revisions remain assessed until source revision or processing rules change. Partial uploads may leave unreferenced objects; they never become viewer rows.

Objects in bucket `main` use UTC observation dates:

```text
sky/YYYY-MM-DD/<dataset-uuid>/<wavelength-group>/source.fits
sky/YYYY-MM-DD/<dataset-uuid>/<wavelength-group>/aligned.fits
sky/YYYY-MM-DD/<dataset-uuid>/<wavelength-group>/preview-<sha256>.png
```

Dataset UUIDs incorporate compatible grid identity, detector-aware upstream product identity, processing revision, and pipeline version. Original observation IDs remain separate. A processing-release date never replaces an observation timestamp. The catalog keeps all published revisions; default selection prefers the newest accepted revision of each source exposure.

Geometric alignment does not establish identical wavelength at every pixel. Metadata retains center wavelength/bandwidth, the wavelength range, source headers, coverage, quality results, registration reference/shift, output WCS, and brightness limits. The viewer displays spectral and background warnings. No zodiacal-light subtraction or motion detection is performed. These thresholds are initial visualization defaults, not scientific certification.

## Source Cache

The command-line pipeline retains source cutouts and SHA-256 hashes in `.tmp/sky-cache/` across runs. Keys include source identity, detector, upstream processing revision and URL, field geometry, pixel scale, collection, and pipeline version. Overlapping wavelength groups with identical geometry can share a cutout; date ranges and display names do not invalidate cached pixels. Calibration, timestamps, quality, alignment, and registration are checked again when a cutout is processed.

Every hit verifies the file size and content hash. Corrupt entries, missing hash files, and interrupted partial downloads are discarded and fetched again. A filesystem lock protects cache reads, writes, and eviction across local processes. Completed cutouts are copied into the current run's work directory before use. The cache retains at most 2 GiB of FITS data, evicting least recently used entries. Removing `.tmp/sky-cache/` safely forces fresh downloads.

Discovery results are not cached: every run queries the complete date range so late releases and changed source revisions remain discoverable. Published and rejected assessments still skip processing through the database. Summaries include `cache_hits` and `cache_misses` for completed source-cutout acquisitions; unsuitable bands rejected before downloading pixels are counted as rejected assessments instead.

GitHub Actions restores the latest cutout cache and saves a new snapshot after the pipeline, including failed runs so completed downloads can be reused during retries. Only public source cutouts and their hashes are included; credentials, database data, logs, and incomplete downloads are excluded. Runner cache availability is best effort under [GitHub's retention and storage limits](https://docs.github.com/en/actions/reference/workflows-and-actions/dependency-caching#usage-limits-and-eviction-policy); a missing cache never changes publication results.

## Local Development And Checks

Requires Python 3.13, uv, Bun, Just, and Docker. Dependencies are locked in `uv.lock`. Certificate verification uses the system trust store.

```sh
cp .env.template .env
just compose
just migrate
just install
just generate
just start
```

Use a separate configuration for a bounded smoke test:

```sh
just generate --config .tmp/sky-smoke.toml
```

Required server/pipeline settings are `DATABASE_URL`, `AWS_ENDPOINT_URL_S3`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, and `AWS_REGION`. These AWS settings apply to private output storage, not the anonymous public source reader. Local Postgres is at `127.0.0.1:5433`; local S3Mock is at `http://127.0.0.1:9090`. Production requires real storage credentials. Neither database rows nor browser code contain storage credentials or public storage URLs.

```sh
just pipeline-test
SKY_INTEGRATION=1 just pipeline-test
uv run ruff check pipeline
uv run ty check pipeline
bun test tests/sky.test.js
bunx oxlint
bunx tsc --noEmit
bun run build
```

Integration tests require migrated local services and reject remote endpoints. They use a temporary Postgres table and delete their S3 fixtures. Tests cover configuration/identity, late releases, overflow/error handling, retries, public S3 location validation, rotated local cutouts, calibration-table preservation, quality masks, native spectral WCS, common-grid alignment, registration thresholds, PNG transparency, persistent brightness/reference settings, reruns, upload/catalog failures, rejected replacements, locks, selection validation, paging, and compatible comparisons. Cache tests cover reuse across work directories, geometry/detector/revision/version invalidation, corruption, incomplete downloads, retry recovery, size limits, least recently used eviction, and source allowlist validation on hits.

Run summaries report discovered, skipped, rejected, published, deferred, and failed counts. Discovery counts represent region/wavelength assignments; the run cap counts new region/source revisions, sharing downloads across overlapping groups. SIA wavelength filtering describes the whole detector, so many discovered products legitimately fail the center-wavelength check. Deferred products are assessed in later runs; known rejected revisions are skipped. A successful run can publish zero new observations, and the viewer requires two published times in one compatible group. Empty discovery and unsuitable products produce explicit successful summaries. Transient processing, discovery, or publication errors produce a nonzero exit status.

## Viewer API

| Endpoint                                                     | Behavior                                                                                      |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| `/api/sky/groups`                                            | Published compatible groups and counts of distinct observation times.                         |
| `/api/sky/observations?region=…&freq=…&grid=…&cursor=…`      | Preferred revisions in pages of 50, with an opaque UUID cursor.                               |
| `/api/sky/manifest?region=…&freq=…&grid=…&frameA=…&frameB=…` | Database-derived selected pair; rejects unpublished, incompatible, or same-time observations. |
| `/api/sky/frames/<dataset-uuid>`                             | Looks up a published row and streams its preview through the authenticated S3 reader.         |

The default group is the first configured group with two accepted observation times; its two newest distinct times form the initial pair. Groups with fewer than two observations show an unavailable state. Selectors retain exact dataset IDs in the URL. The viewer preserves blink, pan, zoom, timeline switching, and evidence details. Accepted comparisons use status `valid`; that status is not a motion result. The pipeline no longer uploads manifest JSON.

## Automation And Rollout

`.github/workflows/pipeline.yml` is a dedicated manual pipeline workflow using the `Production` environment, Python 3.13, locked uv dependencies, a 60-minute timeout, and existing storage plus database secrets. Deployment and ingestion are separate workflows; deployment applies Drizzle migrations before updating the Worker.

The prepared weekly schedule is Mondays at 01:00 UTC, or 09:00 Singapore time. It remains commented out until rollout completes:

1. Apply the generated `sky` migration to the target database.
2. Run the pipeline manually against production settings and publish at least two accepted observation times.
3. Deploy the database-backed viewer and verify selection, previews, evidence, and failure behavior.
4. Uncomment `schedule` in the pipeline workflow after a real comparison passes those checks.

As of October 9, 2026, local and production migrations, synthetic FITS checks, S3Mock/Postgres integration, and database-backed browser checks passed. All synthetic viewer fixtures were removed after testing. Public S3 reads bypassed the IRSA cutout HTTP 503 failures: a live section read transferred 17.9 MB from a 66.1 MB source, retained every extension, and reproduced its native wavelength/bandwidth exactly.

Version 3 incorrectly expanded masked holes during interpolation and rejected the matching July observations. Version 4 uses normalized interpolation and the projected validity mask without changing the 90% coverage or 0.5-pixel registration requirements. A local smoke run covering July 20–28, 2026 assessed 84 real QR3 products, published three observations with about 95% usable coverage, and had zero transient failures. Eighty products failed the center-wavelength check; one failed common valid coverage. All nine published assets, transparent previews, database-derived comparison, timeline switching, blink controls, and evidence details were verified locally. A rerun skipped all 84 assessments without duplicate rows.

A subsequent July 23–26 smoke run discovered 146 region/product assignments, skipped 49 existing assessments, rejected 90 unsuitable assignments, and published seven observations with zero failures: four in Northern Deep Field West and three in Northern Deep Field East. Both new default pairs passed the database-derived manifest and transparent-preview checks, and all 39 assets across the 13 locally published observations were verified. Eight real cutouts were retained in the persistent cache and verified again with network downloading disabled. A rerun skipped all 146 assessments without duplicate rows or downloads. The 25 Python tests, 7 viewer tests, lint/type checks, and production build passed.

The corrected version has not been run against production. The database-backed Worker has not been deployed, and weekly scheduling remains disabled pending production publication and viewing checks. Other date ranges still need real-data assessment. Existing `spherex/` objects are retained during rollout.

The current architecture is recorded in [ADR 0007](../docs/adr/0007-automated-sky-catalog.md).
