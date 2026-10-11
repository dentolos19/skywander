# Automated Sky Dataset Pipeline

The Python pipeline discovers SPHEREx QR3 products, builds calibrated weekly mosaics, and publishes matching comparison layers for a persistent sky map. The original observation catalog and viewer remain available for links containing explicit observation IDs.

Python modules and configuration live directly in `scripts/`. Python test suites and shared synthetic fixtures live directly in `tests/`, alongside the viewer tests. Run `just test` for the TypeScript and Python suites.

## Weekly Sky Atlas

The default run publishes weekly comparison layers for one navigable sky map. `atlas` defines a 3° square TAN footprint around the North Ecliptic Pole, with both `0.910um` and `0.931um` available throughout the footprint. The three region entries remain as bookmarks and as configuration for the retained individual-observation pipeline.

```text
Complete SIA Discovery → Deduplicated Source Revisions → Public S3 FITS And Verified Cache
    → Native Pixel Wavelength/Quality Masks → Inverse-Variance Weekly Mosaics
    → Shared Registered Patches → Matching HiPS Pyramids → Private Assets → Ready Comparison Rows
```

Weeks run Monday 00:00 UTC through the next Monday. Incomplete weeks and weeks with deferred or transiently failed source assessments remain unpublished. The source cap is shared across wavelength groups. Late releases produce immutable new weekly and comparison revisions; previous shared links remain valid. Patches with unsuitable coverage or registration are excluded instead of filled. The first accepted pair establishes a persistent brightness scale for its atlas version and wavelength.

New objects use separate versioned prefixes:

```text
atlas/<version>/sources/<assessment-id>/source.fits
atlas/<version>/sources/<assessment-id>/<wavelength>/fragment.fits
atlas/<version>/weeks/<mosaic-id>/<wavelength>/mosaic.fits
atlas/<version>/comparisons/<comparison-id>/<a-or-b>/properties
atlas/<version>/comparisons/<comparison-id>/<a-or-b>/Moc.fits
atlas/<version>/comparisons/<comparison-id>/<a-or-b>/coverage.json
atlas/<version>/comparisons/<comparison-id>/<a-or-b>/Norder3/Allsky.png
atlas/<version>/comparisons/<comparison-id>/<a-or-b>/Norder3–6/Dir<directory>/Npix<pixel>.png
```

`atlas_sources`, `sky_mosaics`, `sky_comparisons`, and `sky_bookmarks` retain assessments, exact exposure timestamps, separate week boundaries, calibrated arrays, coverage, and evidence. All required uploads precede catalog publication. The map keeps DSS2 Color available while weekly coverage is missing. App-owned resource endpoints expose immutable HiPS assets without storage URLs or credentials.

Run `uv run python scripts/run.py` for the atlas and `uv run python scripts/run.py --observations` for the retained observation pipeline. Configurations without an atlas still run the observation pipeline. Increment `ATLAS_VERSION` in `scripts/atlas.py` when atlas processing rules change; wavelength and geometry changes also create separate compatible versions.

The Python pipeline uses a persistent Postgres session for publication locks. For Neon, it converts a pooled `DATABASE_URL` hostname to the corresponding direct endpoint, preserving the credentials and connection parameters. This affects only Python ingestion. A query every 30 seconds keeps the session active during discovery, downloads, and image processing. A lost session fails the run instead of reconnecting without its locks; rerun the workflow to resume from committed assessments. See [Neon's pooling restrictions](https://neon.com/docs/connect/connection-pooling) and [idle compute behavior](https://neon.com/docs/connect/connection-latency).

See [ADR 0008](../docs/adr/0008-weekly-sky-map.md) for the weekly map decision and rationale. [The specifications](../docs/specs.md#weekly-atlas-and-hips-contracts) define its implementation, interfaces, visualization limits, library attribution, and validation. The following sections describe the retained individual-observation pipeline.

## Configuration

Edit `scripts/config.toml`. Three fields are configured in the northern deep survey, each with a 0.3° square field, 6.2 arcseconds per output pixel, collection `spherex_qr3_deep`, and observations from August 1, 2025. The two additional fields are separate patches near the North Ecliptic Pole.

| Region                   | ICRS RA | ICRS Dec | Wavelength Group | Accepted Center Wavelengths |
| ------------------------ | ------- | -------- | ---------------- | --------------------------- |
| North Ecliptic Pole      | 270°    | 66.5607° | `0.910um`        | 0.9075–0.9125 µm.           |
| Northern Deep Field West | 269.5°  | 66.7°    | `0.910um`        | 0.9075–0.9125 µm.           |
| Northern Deep Field East | 270.5°  | 66.4°    | `0.931um`        | 0.9285–0.9335 µm.           |

The east field uses a different band because native spectral calibration changes with position on the detector. Comparisons remain within each field and wavelength group.

Each region defines a unique path-safe ID, name, coordinates, field size, pixel scale, QR3 collection, dates, and wavelength groups. Dates are unquoted TOML dates. An explicit end date includes that entire UTC day; an omitted end date uses the run time. Groups may span at most 0.005 µm. Output dimensions must be between 8 and 2048 pixels per side. `max_products` limits each run to at most 100 new source products, oldest first.

Geometry, collection, wavelength settings, quality/registration thresholds, and the pipeline version define a compatible grid fingerprint. Dates and display names do not change that identity. Increment `PIPELINE_VERSION` in `scripts/config.py` when changing processing algorithms; existing published versions remain available.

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
just install
just compose
just migrate
just generate
just start
```

Use a separate configuration for a bounded smoke test:

```sh
just generate --config .tmp/sky-smoke.toml
```

Required server/pipeline settings are `DATABASE_URL`, `AWS_ENDPOINT_URL_S3`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, and `AWS_REGION`. These AWS settings apply to private output storage, not the anonymous public source reader. Local Postgres is at `127.0.0.1:5433`; local S3Mock is at `http://127.0.0.1:9090`. Production requires real storage credentials. Neither database rows nor browser code contain storage credentials or public storage URLs.

```sh
just test
SKY_INTEGRATION=1 just test
uv run ruff check scripts tests
uv run ty check scripts tests
bun run test
bunx oxlint
bunx tsc --noEmit
bun run build
```

Integration tests require migrated local services and reject remote endpoints. They use a temporary Postgres table and delete their S3 fixtures. Tests cover configuration/identity, late releases, overflow/error handling, retries, public S3 location validation, rotated local cutouts, calibration-table preservation, quality masks, native spectral WCS, common-grid alignment, registration thresholds, PNG transparency, persistent brightness/reference settings, reruns, upload/catalog failures, rejected replacements, locks, selection validation, paging, and compatible comparisons. Cache tests cover reuse across work directories, geometry/detector/revision/version invalidation, corruption, incomplete downloads, retry recovery, size limits, least recently used eviction, and source allowlist validation on hits. Database session tests cover Neon direct-host conversion, idle heartbeats, lock lifetime, and terminated sessions without reconnection.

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

`.github/workflows/pipeline.yml` supports manual runs and an enabled Monday schedule at 00:00 UTC, or 08:00 Singapore time. It uses the `Production` environment, Python 3.13, locked uv dependencies, and the five storage/database secrets listed above. Runs use a concurrency group per workflow and branch. A newer run on the same branch cancels the active run; rerun ingestion to resume from committed assessments. The workflow installs dependencies, applies migrations, restores public cutouts, and runs `uv run --locked python scripts/run.py`. It saves completed cached downloads even after a failed run. Matplotlib selects its file-rendering backend in code; no `MPLBACKEND` or `UV_LOCKED` workflow variable is needed.

Deployment and ingestion are separate workflows. `.github/workflows/deploy.yml` runs `just deploy`, then `just migrate`. The deploy recipe validates and uploads all five app settings as Cloudflare secrets before deploying; it does not run migrations or ingestion itself. Use production credentials, not the local template values.

Complete these steps before the first production atlas run:

1. Ensure the production schema is current. Ingestion migrates before processing; the deployment workflow migrates after deploying. Apply `just migrate` explicitly when needed before making schema-dependent Worker code live.
2. Deploy the map and manually run ingestion until two completed weeks have accepted shared coverage with no deferred inputs.
3. Verify navigation, both comparison layers, blinking, evidence, and failure recovery in production before the next scheduled run.

As of October 9, 2026, the atlas migration has been applied locally. Complete discovery for July 20 through August 3, 2026 found 419 distinct QR3 source revisions. All were assessed, producing four weekly mosaics and ready July 20/July 27 comparisons for both wavelengths. Shared coverage is 27.3% for `0.910um` and 25.9% for `0.931um`. Repeating the run skipped all 419 assessments and published no duplicate mosaics or comparisons. The 13 existing published observations and their 39 assets remain available.

That October 9 local validation passed 33 Python tests, including S3Mock/Postgres integration, and 14 viewer/API tests, along with lint, type checks, and the production build. Browser checks covered real weekly layers, shared URLs, bookmark navigation, automatic blink, image failure recovery, mobile layout, polar navigation, and retained observation links. Synthetic catalog fixtures were removed after testing.

October 11 chat records report 70 TypeScript tests and desktop/mobile browser checks for the custom object controls and Analysis panel. The database-session fix passed 39 Python tests, lint, and type checks, plus a read-only production direct-connection check over TLS. The failed CI run still needs a new run using the fix; rerunning an old workflow uses its original code. These results were reported by the implementation tasks and were not rerun for this documentation update.

Current production atlas publication and Worker rollout have not been reverified here. Local observations and assets do not populate production. Physical phones, other date ranges, broader scientific calibration, and production costs remain unverified. Existing `spherex/` and `sky/` objects are retained during rollout.

The current architecture is recorded in [ADR 0008](../docs/adr/0008-weekly-sky-map.md). [ADR 0007](../docs/adr/0007-automated-sky-catalog.md) documents the retained observation catalog, and [ADR 0010](../docs/adr/0010-session-bound-pipeline-publication.md) records the direct-session publication requirement.
