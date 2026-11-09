# Automated Atlas Dataset Pipeline

## Resumable generation

The November 3 implementation supersedes the older automation and single-grid defaults below. See ADRs [0031](../docs/adr/0031-resumable-discovery.md), [0032](../docs/adr/0032-committed-registration.md), [0033](../docs/adr/0033-independent-generation-workloads.md), and [0034](../docs/adr/0034-bounded-atlas-cells.md).

Apply the two additive discovery migrations before running. `atlas_discovery_windows` retains only complete successful window responses for reuse within 24 hours; expired windows are reconciled on the next invoked scan. `atlas_refreshes` freezes each cell/band horizon until its backlog is drained. Overflow detection, complete discovery before processing, native calibration, quality masks, and immutable publications remain required.

`just generate` processes all configured cells/bands and then moving regions. `just generate --atlas-only` and `just generate --moving-only` isolate workloads. `just generate --atlas-only --weekly` explicitly maintains retained weekly products. Weekly assets/APIs remain available between rebuilds. `atlas.cells` adds bounded cells inheriting the root size, pixel scale, dates, collection and bands. East/west cells are seeded beside the original footprint. The 100 distinct upstream revision cap is shared across all atlas cells and bands; the moving path has its own cap.

Generation now runs only on relevant pipeline/schema/migration/dependency changes or manual dispatch, with no schedule. Manual `workload` accepts `all`, `atlas`, or `moving`: `gh workflow run generate.yml --ref main -f workload=atlas`. Active generation is preserved; the default pending queue coalesces later refresh requests. Each independent matrix job makes at most three attempts with 30/60-second backoff, saves its cache, then dispatches only its own catch-up workload on successful progress. App-only pushes do not refresh data. Deployment remains independent.

Moving registration uses committed reference pixels and persisted replay order. Fingerprint version 3 creates new assessments without deleting old frames. SHA-256-checked registration checkpoints share the disposable 2 GiB cache; missing checkpoints rebuild from published FITS.

Snapshots reuse PNGs at `<cell-version>/tiles/<sha256>.png`; row-owned resource maps authorize shared objects. Existing per-snapshot paths and links remain valid. Aggregate manifests reference immutable published cell snapshots; both bands retain independent identities and common per-band brightness. The viewer loads referenced cells together. Cell overlaps have deterministic layer precedence, not cross-cell per-pixel timestamp arbitration. Different spatial cutouts share a bounded 128 MiB LRU of ETag-keyed upstream byte blocks; cold blocks still require range requests. Keep these limits when interpreting aggregate imagery.

This is a local implementation, not a production publication record. No production generation, migration, deployment or cost claim is implied.

The Python pipeline discovers SPHEREx QR3 products, builds cumulative latest-valid snapshots, and maintains calibrated weekly comparison layers for a persistent atlas map. The original observation catalog and viewer remain available for links containing explicit observation IDs.

Feature names and diagnostics use Atlas terminology. Runtime files are `.tmp/atlas-cache/` and `.tmp/atlas-summary.json`; Python integration checks use `ATLAS_INTEGRATION=1`. Runner cutout caches use the `v1-cutouts` namespace, so the first run after this rename may download sources again. The retained `sky/` object prefix, `/api/sky/` URLs, HiPS protocol names remain compatible. See [the naming contract](../docs/standards.md#atlas-naming).

Python modules and configuration live directly in `scripts/`. Python test suites and shared synthetic fixtures live directly in `tests/`, alongside the viewer tests. Run `just test` for TypeScript and `uv run python -m unittest discover -s tests -v` for Python.

## Atlas Products

The default run publishes cumulative daily snapshots for one navigable atlas map; `--weekly` explicitly rebuilds retained weekly products. Bounded adjacent cells inherit the central grid settings. `atlas` defines a 3° square TAN footprint around the North Ecliptic Pole, with both `0.910um` and `0.931um` available throughout the footprint. Region entries become bookmarks and configure the retained individual-observation pipeline. Regions marked `moving_objects = true` are also processed in every default run; see [Moving-Object Regions](#moving-object-regions).

```text
Complete SIA Discovery → Deduplicated Source Revisions → Public S3 FITS And Verified Cache
    → Native Pixel Wavelength/Quality Masks → Latest-Valid-Pixel Daily Snapshots
    → Single-Layer HiPS Pyramids → Private Assets → Published Snapshot Rows
    → Retained Weekly Mosaics And Registered Comparison Pairs
```

The following week-specific rules apply to the retained comparison products. Snapshot rules are in [Latest Valid Snapshots](#latest-valid-snapshots). Weeks run Monday 00:00 UTC through the next Monday. Incomplete weeks and weeks with deferred or transiently failed source assessments remain unpublished. The source cap is shared across wavelength groups. Late releases produce immutable new weekly and comparison revisions; previous shared links remain valid. Patches with unsuitable coverage or registration are excluded instead of filled. The first accepted pair establishes a persistent brightness scale for its atlas version and wavelength.

For each completed week, logs show assessed/required source revisions and the pending count. `weeks_complete` and `weeks_pending` describe assessment readiness; `comparisons_ready` counts ready comparisons already in the current atlas catalog. `mosaics` and `published` count only new assets from this run. A green batch with zero new publications can be normal while its affected weeks remain incomplete.

New atlas objects use these versioned keys in the private `atlas` bucket:

```text
<version>/sources/<assessment-id>/source.fits
<version>/sources/<assessment-id>/<wavelength>/fragment.fits
<version>/snapshots/<snapshot-id>/aligned.fits
<version>/snapshots/<snapshot-id>/a/<HiPS-resource>
<version>/weeks/<mosaic-id>/<wavelength>/mosaic.fits
<version>/comparisons/<comparison-id>/<a-or-b>/properties
<version>/comparisons/<comparison-id>/<a-or-b>/Moc.fits
<version>/comparisons/<comparison-id>/<a-or-b>/coverage.json
<version>/comparisons/<comparison-id>/<a-or-b>/Norder3/Allsky.png
<version>/comparisons/<comparison-id>/<a-or-b>/Norder3–6/Dir<directory>/Npix<pixel>.png
```

Production uses Neon Object Storage; local S3Mock initializes `atlas` and `main`. Existing endpoint, region, and credential settings serve both buckets using path-style SigV4 requests. Object keys start with the 24-character atlas version, so the full S3 location is `s3://atlas/<version>/…`. There is no redundant `atlas/` directory inside the bucket. Retained `sky/` observations stay in `main`.

The pipeline and app use `atlas` exclusively for atlas reads. An atlas asset stored only in `main` is treated as missing. No errors trigger another bucket lookup. Authentication, network, and service failures propagate normally. See [ADR 0016](../docs/adr/0016-strict-storage-buckets.md) and [ADR 0017](../docs/adr/0017-root-atlas-keys.md).

`atlas_sources`, `atlas_snapshots`, `atlas_mosaics`, `atlas_comparisons`, and `atlas_bookmarks` retain assessments, exact exposure timestamps, separate week boundaries, calibrated arrays, coverage, and evidence. All required uploads precede catalog publication. The map keeps DSS2 Color visible wherever snapshot coverage is missing. App-owned resource endpoints expose immutable HiPS assets without storage URLs or credentials.

Individual observation assessments use `atlas_observations`, renamed from `sky`. The same migration renames the former `sky_mosaics`, `sky_comparisons`, and `sky_bookmarks` tables in place. Apply migrations before running this pipeline against an older schema. IDs, metadata, source revisions, object keys, and existing comparisons are preserved. Pause older ingestion jobs and coordinate the production migration with Worker deployment; the old code cannot query the renamed tables. See [ADR 0014](../docs/adr/0014-atlas-table-names.md).

Increment `SNAPSHOT_VERSION` in `scripts/snapshots.py` when snapshot composition rules change. Run `uv run python scripts/run.py` for the atlas and moving-object regions, `uv run python scripts/run.py --observations` for the retained observation pipeline across every region, and `uv run python scripts/run.py --region <id>` for only the named regions without the atlas. Configurations without an atlas still run the observation pipeline. Increment `ATLAS_VERSION` in `scripts/atlas.py` when atlas processing rules change; wavelength and geometry changes also create separate compatible versions.

The Python pipeline uses a persistent Postgres session for publication locks. For Neon, it converts a pooled `DATABASE_URL` hostname to the corresponding direct endpoint, preserving the credentials and connection parameters. This affects only Python ingestion. A query every 30 seconds keeps the session active during discovery, downloads, and image processing. A lost session fails the run instead of reconnecting without its locks; rerun the workflow to resume from committed assessments. See [Neon's pooling restrictions](https://neon.com/docs/connect/connection-pooling) and [idle compute behavior](https://neon.com/docs/connect/connection-latency).

See [ADR 0008](../docs/adr/0008-weekly-sky-map.md) for the weekly map decision and rationale. [The specifications](../docs/specs.md#weekly-atlas-and-hips-contracts) define its implementation, interfaces, visualization limits, library attribution, and validation. The following sections describe the retained individual-observation pipeline.

## Configuration

Edit `scripts/config.toml`. Three fields are configured in the northern deep survey, each with a 0.3° square field, 6.2 arcseconds per output pixel, collection `spherex_qr3_deep`, and observations from August 1, 2025. The two additional fields are separate patches near the North Ecliptic Pole.

| Region                   | ICRS RA | ICRS Dec | Wavelength Group | Accepted Center Wavelengths    |
| ------------------------ | ------- | -------- | ---------------- | ------------------------------ |
| North Ecliptic Pole      | 270°    | 66.5607° | `0.910um`        | 0.9075–0.9125 µm.              |
| Northern Deep Field West | 269.5°  | 66.7°    | `0.910um`        | 0.9075–0.9125 µm.              |
| Northern Deep Field East | 270.5°  | 66.4°    | `0.931um`        | 0.9285–0.9335 µm.              |
| Asteroid 29 Amphitrite   | 237.58° | −27.57°  | `0.75-1.15um`    | 0.75–1.15 µm (moving objects). |

The east field uses a different band because native spectral calibration changes with position on the detector. Comparisons remain within each field and wavelength group. The Amphitrite entry is a 1° moving-object region in collection `spherex_qr3`, limited to August 5–11, 2026.

Each region defines a unique path-safe ID, name, coordinates, field size, pixel scale, QR3 collection, dates, and wavelength groups. Dates are unquoted TOML dates. An explicit end date includes that entire UTC day; an omitted end date uses the run time. Groups may span at most 0.005 µm, or 1.5 µm in a region with `moving_objects = true`. Output dimensions must be between 8 and 2048 pixels per side. `max_products` limits each run to at most 100 new source products, oldest first.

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

Retained individual-observation objects in bucket `main` use UTC observation dates:

```text
sky/YYYY-MM-DD/<dataset-uuid>/<wavelength-group>/source.fits
sky/YYYY-MM-DD/<dataset-uuid>/<wavelength-group>/aligned.fits
sky/YYYY-MM-DD/<dataset-uuid>/<wavelength-group>/preview-<sha256>.png
```

Moving-object regions follow these steps with the partial-coverage rules and predictions in [Moving-Object Regions](#moving-object-regions).

Dataset UUIDs incorporate compatible grid identity, detector-aware upstream product identity, processing revision, and pipeline version. Original observation IDs remain separate. A processing-release date never replaces an observation timestamp. The catalog keeps all published revisions; default selection prefers the newest accepted revision of each source exposure.

Geometric alignment does not establish identical wavelength at every pixel. Metadata retains center wavelength/bandwidth, the wavelength range, source headers, coverage, quality results, registration reference/shift, output WCS, and brightness limits. The viewer displays spectral and background warnings. No zodiacal-light subtraction or motion detection is performed. These thresholds are initial visualization defaults, not scientific certification.

## Moving-Object Regions

A moving-object region publishes every usable SPHEREx exposure of a small field as its own frame, with JPL's predicted positions of known asteroids and comets in that frame. The frames show an object moving between exposure times. They are not composites, and the predictions are reference information rather than detections. See [ADR 0022](../docs/adr/0022-moving-object-regions.md) and the [specification](../docs/specs.md#moving-object-regions).

To add a region:

1. Choose a known object that SPHEREx imaged. Asteroids stay near the ecliptic; the North Ecliptic Pole fields have almost none. SPHEREx points about 90° from the Sun, so an object is observed when its solar elongation is near 90°. As of October 20, 2026, collection `spherex_qr3` covered July 20 to about September 6, 2026. Use [JPL Horizons](https://ssd.jpl.nasa.gov/horizons/) for the object's track, then confirm overlapping exposures with an IRSA SIA query for those dates.
2. Center a region of at most 1° on the part of the track SPHEREx observed, and limit `start_date`/`end_date` to that visit.
3. Set `moving_objects = true` and add one wavelength group covering a detector band. Detector D1's filter reaches about 1.13 µm, so `0.75`–`1.15` µm keeps every D1 exposure.

```toml
[[regions]]
id = "amphitrite"
name = "Asteroid 29 Amphitrite"
ra = 237.58
dec = -27.57
size_deg = 1.0
pixel_scale_arcsec = 6.2
collection = "spherex_qr3"
start_date = 2026-08-05
end_date = 2026-08-11
moving_objects = true

[[regions.wavelengths]]
id = "0.75-1.15um"
min_um = 0.75
max_um = 1.15
```

Run one region locally without the atlas:

```sh
just migrate
just generate --region amphitrite
```

Processing differs from other observations as follows:

- `OVERFLOW` and `OUTLIER` pixels are kept, because SPHEREx sets them on the cores of bright and moving sources; masking them left a hole where Amphitrite was. All other quality-bad bits, including cosmic-ray `TRANSIENT`, stay masked.
- A frame needs at least 25% valid region coverage and the region center inside the exposure. SPHEREx sweeps across the field, so partial frames are normal; uncovered sky stays transparent.
- Registration compares each frame with combined coverage translated into the widest initial exposure's coordinates. Stored shifts therefore share one anchor, including on reruns, and accumulated drift must stay within 0.5 pixels. It needs at least 10% overlap. Only the internal registration reference is translated; published imagery and predictions retain their output WCS grid. See [ADR 0024](../docs/adr/0024-anchor-relative-registration.md).
- A frame without enough overlap waits for later frames. Persist its current published-frame count in `atlas_frame_retries` and leave it out of capped selection until that grid gains another published frame. This lets later bridging exposures enter a batch without raising the source cap. Committed deferrals count as catch-up progress; unchanged waiting frames eventually stop continuation. See [ADR 0025](../docs/adr/0025-moving-frame-retries.md).
- Before upload, each frame asks the [JPL Small-Body Identification API](https://ssd-api.jpl.nasa.gov/doc/sb_ident.html) for known objects brighter than V 19 at the mid-exposure time, using SPHEREx's recorded geocentric position and velocity. Results are stored under `metadata.known_objects` with pixel positions on the frame and a `covered` flag that is false when the exposure did not observe that position. A JPL failure leaves the frame unpublished and retryable. One lookup took about 27 seconds during local validation.
- Frames use the observation keys in bucket `main` and appear in `/api/sky/groups` and `/api/sky/observations`. Until the map gains moving-object controls, compare two frames with `/?region=<id>&freq=<group>&frameA=<uuid>&frameB=<uuid>`.
- Default runs report these frames as `frames_published`, `frames_rejected`, `frames_deferred`, `frames_waiting` (newly recorded coverage-dependent deferrals), and `frames_failed`. Failures and deferrals also count toward the run's `failed` and `deferred` totals, which control catch-up.

Each frame stores its source cutout, aligned FITS, and preview. Measure a region's storage before adding many more.

Apply the additive `20261024062102_frame_retries` migration with `just migrate` before running this pipeline version. Anchor-relative registration changes only moving-object fingerprints (`registration_version = 2`), so `just generate --region amphitrite` creates corrected frames while preserving earlier rows and assets. Old moving-object comparisons marked `accepted-coverage` return a reprocessing message; use the newly published frame IDs for comparison. Ordinary observation and atlas identities are unchanged.

## Candidate Detection

Moving-object grids get automated candidates after processing ([ADR 0035](../docs/adr/0035-automated-candidate-detection.md), [specification](../docs/specs.md#candidate-detection)). `run.py` calls it automatically; failures appear as `candidates_failed` and never fail the run. Other counts: `candidates_runs`, `candidates_stored`, `candidates_skipped`.

```
uv run --env-file .env python scripts/detect_candidates.py --region amphitrite [--force] [--ranker robust]
uv run --env-file .env python scripts/detect_candidates.py --region amphitrite --dry-run
uv run --env-file .env python scripts/detect_candidates.py --region amphitrite --evaluate [--inject]
uv run --env-file .env python scripts/seed_demo.py   # SYNTHETIC local demo data
```

`--dry-run` prints the summary and top candidates without storing. `--evaluate` writes `.tmp/candidate-evaluation.json` (known-object recovery by magnitude, ranker comparison, ablations, and with `--inject` the completeness curve). Rankers are `motion`, `robust`, `iforest` (default) and `lof`. Thresholds are named constants in `scripts/config.py` (`DETECTION_*`, `LINK_*`, `STATIONARY_*`, `PRIORITY_*`). `.tmp/candidates/<grid>/` caches downloaded frames. Apply the additive migration before running.

## Source Cache

The command-line pipeline retains source cutouts and SHA-256 hashes in `.tmp/atlas-cache/` across runs. Keys include source identity, detector, upstream processing revision and URL, field geometry, pixel scale, collection, and pipeline version. Overlapping wavelength groups with identical geometry can share a cutout; date ranges and display names do not invalidate cached pixels. Calibration, timestamps, quality, alignment, and registration are checked again when a cutout is processed.

Every hit verifies the file size and content hash. Corrupt entries, missing hash files, and interrupted partial downloads are discarded and fetched again. A filesystem lock protects cache reads, writes, and eviction across local processes. It uses `fcntl` on Linux and macOS and `msvcrt` byte-range locking on Windows, so the pipeline also runs natively on Windows. Completed cutouts are copied into the current run's work directory before use. The cache retains at most 2 GiB of FITS data, evicting least recently used entries. Removing `.tmp/atlas-cache/` safely forces fresh downloads.

Complete discovery windows are cached in Postgres for 24 hours and refresh horizons survive capped runs. Expired windows are reconciled on an invoked refresh; errors never certify completeness. Committed assessments still skip processing. Source `cache_hits`/`cache_misses` describe pixel acquisitions, separately from discovery reuse. See [current operations](#resumable-generation).

Both jobs reuse uv dependency caching. Generation caches Bun downloads under an OS/architecture/`bun.lock` key, restoring reusable packages across lockfile changes. Frozen dependency installation and hooks still run on hits. GitHub Actions restores the latest cutout snapshot for the current workload with `v1-cutouts-${{ matrix.workload }}-` and saves `v1-cutouts-${{ matrix.workload }}-${{ github.run_id }}-${{ github.run_attempt }}` after the pipeline, including failed runs so completed downloads can be reused during retries. Only public source cutouts and their hashes are included; credentials, database data, logs, and incomplete downloads are excluded. Runner cache availability is best effort under [GitHub's retention and storage limits](https://docs.github.com/en/actions/reference/workflows-and-actions/dependency-caching#usage-limits-and-eviction-policy); a missing cache never changes publication results.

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
just generate --config .tmp/atlas-smoke.toml
```

Required server/pipeline settings are `DATABASE_URL`, `AWS_ENDPOINT_URL_S3`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, and `AWS_REGION`. These AWS settings apply to private output storage, not the anonymous public source reader. Local Postgres is at `127.0.0.1:5433`; local S3Mock is at `http://127.0.0.1:9090`. Production requires real storage credentials. Neither database rows nor browser code contain storage credentials or public storage URLs.

Locally, `just migrate` and `just test` start Compose services automatically and stop them after success, as `just start` and `just generate` do. Compose startup and teardown skip Docker when `CI=true`; hosted jobs use production endpoints. Builds, dependency installation, and lint/type checks do not start services.

```sh
just test
uv run python -m unittest discover -s tests -v
just migrate
just compose
ATLAS_INTEGRATION=1 uv run --env-file .env python -m unittest discover -s tests -v
uv run ruff check scripts tests
uv run ty check scripts tests
bun test tests/*.test.ts
bun lint
bun check --no-script
bun run build
```

Integration tests require migrated local services and reject remote endpoints. They use a temporary Postgres table and delete their S3 fixtures. Tests cover configuration/identity, late releases, overflow/error handling, retries, public S3 location validation, rotated local cutouts, calibration-table preservation, quality masks, native spectral WCS, common-grid alignment, registration thresholds, PNG transparency, persistent brightness/reference settings, reruns, upload/catalog failures, rejected replacements, locks, selection validation, paging, and compatible comparisons. Cache tests cover reuse across work directories, geometry/detector/revision/version invalidation, corruption, incomplete downloads, retry recovery, size limits, least recently used eviction, and source allowlist validation on hits. Database session tests cover Neon direct-host conversion, idle heartbeats, lock lifetime, and terminated sessions without reconnection. Moving-object tests cover region configuration, JPL request and response handling, partial-coverage registration, deferral, routing, `--region`, and catch-up counts without network access.

Run summaries report discovered, skipped, rejected, published, deferred, and failed counts. Discovery counts represent region/wavelength assignments; the run cap counts new region/source revisions, sharing downloads across overlapping groups. SIA wavelength filtering describes the whole detector, so many discovered products legitimately fail the center-wavelength check. Deferred products are assessed in later runs; known rejected revisions are skipped. A successful run can publish zero new observations, and the viewer requires two published times in one compatible group. Empty discovery and unsuitable products produce explicit successful summaries. Transient processing, discovery, or publication errors produce a nonzero exit status.

## Viewer API

| Endpoint                                                     | Behavior                                                                                      |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| `/api/sky/groups`                                            | Published compatible groups and counts of distinct observation times.                         |
| `/api/sky/observations?region=…&freq=…&grid=…&cursor=…`      | Preferred revisions in pages of 50, with an opaque UUID cursor.                               |
| `/api/sky/manifest?region=…&freq=…&grid=…&frameA=…&frameB=…` | Database-derived selected pair; rejects unpublished, incompatible, or same-time observations. |
| `/api/sky/frames/<dataset-uuid>`                             | Looks up a published row and streams its preview through the authenticated S3 reader.         |

For retained individual-observation links, the default group is the first configured group with two accepted observation times; its two newest distinct times form the initial pair. Groups with fewer than two observations show an unavailable state. Selectors retain exact dataset IDs in the URL. The viewer preserves blink, pan, zoom, timeline switching, and evidence details. Accepted comparisons use status `valid`; that status is not a motion result. The pipeline no longer uploads manifest JSON.

## Automation And Rollout

The Cloudflare Deployment and Atlas Generation workflows remain independent. Generation uses relevant-change push filters and manual `workload` dispatch, preserves active runs, and processes atlas/moving jobs independently. Deployment keeps its existing triggers and cancellation policy. Both use Production credentials and locked dependencies. Source and registration caches remain disposable. See [current operations](#resumable-generation).

After a successful batch commits at least one accepted/rejected assessment or coverage-dependent moving-frame deferral and leaves deferred revisions, the final step dispatches another `generate.yml` run on the same branch without inputs. Unchanged waiting records do not count as progress. Both workflows need Contents read permission for checkout; generation also needs Actions write permission for catch-up. When any permissions are declared, omitted scopes are disabled: omitting `contents: read` makes checkout of this private repository fail with “Repository not found.” See the [checkout permissions](https://github.com/actions/checkout#recommended-permissions). No new secret is required. Each continuation repeats complete discovery and assesses at most 100 new revisions. Cache saving precedes dispatch. Failure, cancellation, no progress, or a drained backlog stops continuation. A failed dispatch fails the job; a new manual generation run resumes from committed assessments. Cancel any active and queued generation runs to stop a catch-up chain. See [ADR 0011](../docs/adr/0011-automatic-pipeline-catch-up.md), [ADR 0023](../docs/adr/0023-separate-generation-workflow.md), [ADR 0025](../docs/adr/0025-moving-frame-retries.md), and the [catch-up specification](../docs/specs.md#automatic-ingestion-catch-up).

Use `gh workflow run generate.yml --ref main -f workload=atlas` for atlas generation, or choose `moving`/`all`. Use `gh workflow run deploy.yml --ref main` for deployment. Archive freshness requires a qualifying pipeline change or manual invocation; no schedule is enabled.

On October 17, 2026, the user requested a remote data reset. Production run [39018146990](https://github.com/dentolos19/tekong/actions/runs/39018146990) was canceled before clearing database `main` on branch `production` in Space Tekong. The five application tables then in production (`sky`, `atlas_sources`, `sky_bookmarks`, `sky_mosaics`, and `sky_comparisons`) were truncated together. Verification returned zero rows in every table, while the two Drizzle migration-history rows remained. The table-rename migration was not applied remotely during this reset.

Neon deleted 2,247 visible objects from bucket `main`; bucket `atlas` was already empty. Both listings were verified empty and both bucket definitions remained private. The reset did not clear local development data or provider-retained history. No ingestion jobs were active or queued afterward. Future push/manual ingestion can repopulate the catalog. Strict bucket routing is implemented locally and requires deployment before the remote app uses it.

On October 17, a later ingestion run had repopulated production. For the root-layout migration, run [39019843565](https://github.com/dentolos19/tekong/actions/runs/39019843565) was canceled and the existing atlas publication lock was acquired. All 89 visible objects were copied from `atlas/<version>/…` to `<version>/…` in bucket `atlas`, with size, ETag, content type, and metadata verified. One transaction updated the owned asset paths in 31 source rows, preserving all 92 assessments. There were no mosaics or comparisons. The originals were then removed and the root listing verified as `1de0b01704d05dcff2f4c6c9/`, with no `atlas/` directory. The local development bucket was also migrated, preserving 141 files and all 166 assessments while updating 49 source rows. Retained observations and bucket `main` were unchanged.

The updated root-layout code has not been deployed or pushed by this task. Deploy it before restarting ingestion; a run from the older revision would recreate the redundant directory. The canceled run was not resumed. The Monday trigger was still configured at that point; [ADR 0018](../docs/adr/0018-event-driven-ingestion.md) subsequently removes it.

The pipeline writes `.tmp/atlas-summary.json` and a GitHub job summary with assessment, backlog, week, and publication counts. Check `snapshots_ready` for analysis availability. `comparisons_ready` describes retained weekly pairs. Once the backlog is drained, zero ready snapshots means no accepted source could form a daily snapshot; inspect assessment exclusions. Zero ready weekly comparisons separately means no suitable pair passed its registration checks. Automatic catch-up can consume several hours of runner time and repeats archive discovery. Measure production processing/storage costs against the project's budget. Local CLI runs report progress but do not dispatch workflows.

Deployment and ingestion use separate workflows. Deployment runs `just deploy`, which migrates before uploading; generation migrates before processing. The deploy recipe validates the selected environment file and supplies it as the Worker secrets file during `cf deploy`; it runs the existing migration recipe with the same environment selector and skips local Docker, then uploads only if migration succeeds. It does not run ingestion. Keep Cloudflare account/API credentials outside the file because every file key becomes a Worker secret. Failure or cancellation in one workflow does not change the other workflow's status. Both share Production resources, so incompatible schema changes still need coordinated rollout. Use production credentials, not the local template values.

Complete these steps before the first production atlas run:

1. Ensure the production schema is current. Ingestion migrates before processing; `just deploy` migrates before uploading the Worker. Migration failure stops deployment. Schema changes must remain compatible with the running Worker and generation until rollout completes; see [ADR 0027](../docs/adr/0027-migrate-before-deployment.md).
2. Deploy the map and manually run ingestion until two completed weeks have accepted shared coverage with no deferred inputs.
3. Verify navigation, both comparison layers, blinking, evidence, and failure recovery in production before further push/manual ingestion.

As of October 9, 2026, the atlas migration has been applied locally. Complete discovery for July 20 through August 3, 2026 found 419 distinct QR3 source revisions. All were assessed, producing four weekly mosaics and ready July 20/July 27 comparisons for both wavelengths. Shared coverage is 27.3% for `0.910um` and 25.9% for `0.931um`. Repeating the run skipped all 419 assessments and published no duplicate mosaics or comparisons. The 13 existing published observations and their 39 assets remain available.

That October 9 local validation passed 33 Python tests, including S3Mock/Postgres integration, and 14 viewer/API tests, along with lint, type checks, and the production build. Browser checks covered real weekly layers, shared URLs, bookmark navigation, automatic blink, image failure recovery, mobile layout, polar navigation, and retained observation links. Synthetic catalog fixtures were removed after testing.

October 11 chat records report 70 TypeScript tests and desktop/mobile browser checks for the custom object controls and Analysis panel. The database-session fix passed 39 Python tests, lint, and type checks, plus a read-only production direct-connection check over TLS. These results were reported by the implementation tasks and were not rerun for the October 11 documentation update.

On October 12, 2026, investigation of [production run 38116420633](https://github.com/dentolos19/tekong/actions/runs/38116420633) confirmed that the October 11 batch succeeded without a session failure. It discovered 1,193 revisions, accepted 38, rejected 62, and deferred 1,093, with zero new mosaics or comparisons. A read-only production database check found all 100 assessments in the July 20 week and no atlas mosaics or ready comparisons. The cap and fully assessed-week rule explain this outcome. Automatic catch-up and clearer progress are implemented locally; dispatch and new production publication still need a workflow run using this code.

October 12 local validation passed 42 Python tests, including Postgres/S3Mock publication failures, incremental week completion, session lifetime, and catch-up decisions. Ruff, Python type checks, Actionlint, and 77 local documentation links passed. The production catalog check verified that this atlas version had no published mosaics or comparisons; automatic dispatch, new production publication, and Worker viewing were not exercised. Physical phones, other date ranges, broader scientific calibration, and production costs remain unverified. Existing `spherex/` and `sky/` objects are retained during rollout.

Later on October 12, commit `2213c9a` was pushed and deployed. The first manual attempt stopped safely on IRSA HTTP 504 during discovery; a fresh run succeeded and automatically dispatched subsequent batches. [Run 38193182529](https://github.com/dentolos19/tekong/actions/runs/38193182529) completed successfully at 10:10 Singapore time with 500 total assessments, four weekly mosaics, and two ready July 20/July 27 comparisons. It reported 693 deferred revisions and queued the next run. Shared coverage is 27.3% for `0.910um` and 25.9% for `0.931um`, with 49 accepted registration patches in each comparison. Read-only checks verified all 160 listed assets, production catalog/comparison endpoints, immutable image responses, and matching A/B tile masks. Headless Chrome loaded both layers and passed manual A/B switching and blinking at both wavelengths without page errors. Full backlog completion, physical-device behavior, and production costs remain unverified.

The current map architecture is recorded in [ADR 0020](../docs/adr/0020-latest-valid-atlas-snapshots.md), with retained weekly products in [ADR 0008](../docs/adr/0008-weekly-sky-map.md). [ADR 0007](../docs/adr/0007-automated-sky-catalog.md) documents the retained observation catalog, and [ADR 0010](../docs/adr/0010-session-bound-pipeline-publication.md) records the direct-session publication requirement.

## Latest Valid Snapshots

The map now follows [ADR 0020](../docs/adr/0020-latest-valid-atlas-snapshots.md) and the [snapshot contract](../docs/specs.md#latest-valid-atlas-snapshots). After source assessment, the atlas pipeline publishes cumulative daily snapshots from accepted source fragments. A pixel keeps its newest valid exposure through the cutoff; newer holes retain older pixels. Wavelength groups remain separate. Snapshot coverage uses the union of usable source coverage rather than the intersection of two weeks. Truly unobserved sky remains transparent.

`atlas_snapshots` stores immutable revisions and source evidence. Objects live under `<version>/snapshots/<id>/`, with `aligned.fits` and a single `a/` HiPS pyramid. The FITS also contains `OBSERVED_AT`, UTC Unix seconds at each valid pixel. The first snapshot supplies the persistent percentile brightness scale. Snapshot IDs include the ordered preferred source revisions, processing version, and tile encoding. Late revisions republish affected dates while preserving old IDs. Fully assessed days before the earliest pending source day may publish during catch-up; no day containing an unassessed discovered source is published.

The initial conversion reuses source assessments and stored fragments without fetching public source FITS again. It may generate many daily products. Subsequent runs skip unchanged snapshots and load the last unchanged aligned FITS as a checkpoint before applying newer fragments. All required assets upload before each row commits. Failed publication leaves prior snapshots available. `snapshots` counts new snapshots and `snapshots_ready` counts all published revisions for the atlas version. Retained weekly mosaics and comparison APIs continue to be maintained for compatibility.

The catalog endpoint includes snapshot summaries. `/api/sky/snapshots/<id>` returns metadata and a proxy URL; `/api/sky/tiles/<id>/<resource>` serves only allowed published resources with immutable caching. Exact source times and per-pixel provenance distinguish these temporal composites from individual exposures. Pair-specific registration is not a snapshot claim. Apply the new additive `atlas_snapshots` migration and publish snapshots before verifying the new analysis view. Until then the reference map remains usable with an explicit unavailable message.

Merged snapshot validation is recorded in [development notes](../docs/development.md#snapshot-validation-october-17-2026). Production snapshot rollout remains unverified.
