# Backend Operations

The Python backend processes SPHEREx data on demand. A visitor's region or product request becomes a row in D1, the app wakes a Cloudflare Container, and the container drains the queue. NASA's public S3 holds the source FITS files, and the private R2 bucket holds cutouts and finished products. The container has no credentials: it reaches D1 and R2 through the Worker's [data bridge](../../docs/guides/development.md#data-bridge).

This guide covers operating and changing the backend. The [feature specifications](../../docs/references/specifications.md#on-demand-spherex-regions) define what visitors see and the HTTP contracts, [Local Development](../../docs/guides/development.md#backend) covers running it on your machine, and [Deployment](../../docs/guides/deployment.md) covers releases.

## On-Demand Worker

### Discovery

- The worker queries live IRSA SIA for DR1 and QR3 Level 2 spectral images, including wide and deep exposures, and falls back to the [observation index](#observation-metadata-index) when a query fails. Both paths deduplicate FITS objects and processing revisions. DR1 cubes are excluded here. See [ADR 0083](../../docs/decisions/0083-live-irsa-with-index-fallback.md).
- A valid empty live result stays empty and does not fall back. An empty result from an incomplete index leaves coverage unknown. If any collection query fails, all live results are discarded before the fallback, but an overflow keeps the work limit.
- Collection queries run at the same time, ask for identity encoding, and accept at most 16 MiB each, with a five-second connect timeout and a shared 30-second deadline. A slow socket can outlast that deadline, so it is not a hard cutoff.
- The spectral bounds of a whole image are only a hint. SPHEREx wavelength varies across the detector, so an exposure can match the field and the band and still have no pixels at that wavelength inside the field. The worker rejects such exposures; do not weaken the mask or show other wavelengths under the chosen preset.

### Limits and Retries

- A request may read 8 GiB and upload 2 GiB in total across its retries. Each attempt runs for at most 1,800 seconds, and a request can be claimed three times. Reaching a limit ends the request as `limited`, never as a partial generation. See [ADR 0047](../../docs/decisions/0047-region-work-budgets.md).
- The worker freezes the discovered inventory with its source ETags. A retry reuses the inventory and the remaining budget, while an explicit refresh discovers again and resets the allowance. Old limited work never reruns by itself.
- A failed, empty, limited, or canceled attempt keeps the last good generation.
- Canceling revokes the lease. The supervising process checks the lease about every 15 seconds and then stops the job. See [ADR 0042](../../docs/decisions/0042-public-region-cancellation.md).
- Public quotas are separate from these limits. See [Processing Quotas](../../docs/references/specifications.md#processing-quotas-and-exact-cache-reuse).

### Processing and Publication

1. Validate the geometry, dates, wavelength, source location, and release.
2. Read FITS sections from NASA S3 anonymously. Check the date, celestial WCS, units, variance, and ETag.
3. Select wavelengths per pixel, mask bad flags and invalid variance, and reject a source when more than 10% of its selected pixels are unusable. Reproject the rest onto the requested TAN grid and propagate the variance.
4. Build cumulative daily [snapshots](#latest-valid-snapshots).
5. Export one sparse HiPS layer per snapshot at orders 3–6. Upload every asset first, then insert the snapshot rows and commit the generation under the lease.
6. Prepare up to 12 individual-exposure previews, sampled from the earliest and latest sources and then the largest time gaps. This pass stops after 600 seconds, keeps 120 seconds for publishing, and saves its progress at 2, 4, 8, and the final frame. A failure here does not affect the imagery.

WCS-WAVE wavelengths are suitable for visualization. The snapshots are neither motion detections nor science-grade photometry.

### Versions

`processing-version.json` holds the versions and the wavelength presets that Python and TypeScript share.

| Version               | Where                                                      | Raise It When                                                                         |
| --------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `version`             | `processing-version.json`                                  | Calibration, quality, reprojection, snapshots, or a wavelength preset changes         |
| `candidate_version`   | `processing-version.json`                                  | The candidate detector changes                                                        |
| Image product version | `VERSION` in `product_worker.py`                           | Cube, RGB, or difference output changes                                               |
| Spectrum engine       | `ENGINE` in `spectrum.py`, `SPECTRUM_ENGINE` in TypeScript | The measurement or reply changes; also raise `CACHE_VERSION` in the `/spectrum` route |

The queue does not route between versions. The worker rejects a request or inventory that names another version, or none, before it does any work, and the visitor creates a new request. Follow [Scientific Version Cutovers](../../docs/guides/deployment.md#scientific-version-cutovers) when changing one. See [ADR 0050](../../docs/decisions/0050-versioned-region-jobs.md).

## Configuration

`Dockerfile` starts `worker.py --serve` on private port 8080. `serving.py` gives every endpoint the same rules: JSON answers with `no-store`, and a 500 instead of a closed connection on an unexpected error. These endpoints are not public.

| Endpoint        | Purpose                                                                                |
| --------------- | -------------------------------------------------------------------------------------- |
| `POST /wake`    | Drains the region and product queue, one request at a time                             |
| `POST /index`   | Runs one [index](#observation-metadata-index) batch                                    |
| `GET /health`   | Reports whether the worker is busy, whether work is waiting, and the next lease expiry |
| `GET /spectrum` | Measures one position. See [On-Demand Spectrum](#on-demand-spectrum)                   |

- **Pool**: `region-0` through `region-7` are eight reusable slots (`WORKER_LIMIT` in [`backend.server.ts`](../lib/atlas/backend.server.ts)), and a ninth request waits in the queue. `index` and `spectrum` are separate instances of the same `Backend` class, and `maxInstances: 10` in [`alchemy.run.ts`](../../alchemy.run.ts) leaves room for both. See [ADR 0101](../../docs/decisions/0101-eight-region-slots-in-ten-container-pool.md).
- **Supervision**: A Durable Object alarm watches each busy container for as long as work remains and stops an idle one at once. The two-minute inactivity timeout is only a fallback. A lease held by another healthy worker does not keep an idle container awake. See [ADR 0049](../../docs/decisions/0049-active-worker-supervision.md).
- **Stopping**: The serve process exits with code 143 on SIGTERM. Without that handler, Python as PID 1 would ignore the stop signal and keep running, and billing, until the next rollout.
- **Certificates**: The worker adds Cloudflare's runtime CA to the system certificates when the platform provides one. For a local network that needs its own, see [Gateway Certificates](../../docs/guides/development.md#gateway-certificates).

## Container Failure Recovery

| Symptom                                       | Recovery and Resolution                                                                                                                                                                                                                                                                            |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Maximum running instances exceeded.           | Region alarms retry with growing delays for up to 15 minutes, and an index start releases its claim for the next cron. Queue rows and checkpoints are kept. If it persists, compare the running instances with the configured limit. Do not add identities or raise public quotas as a workaround. |
| Concurrency block waited too long.            | Application code keeps lifecycle IO outside Durable Object concurrency blocks, but the Container SDK has its own. Inspect the failing callback and the SDK and runtime logs.                                                                                                                       |
| Container unavailable or restarting.          | Region watches retry within the recovery window. Wait before retrying the saved job from Regions, and do not submit duplicates. An index claim expires after 900 seconds if its recovery was interrupted.                                                                                          |
| Index health cannot be confirmed.             | Two health retries come before release. Finished metadata and the checkpoint remain, and the next cron resumes. A failed stop keeps the claim until it expires. If it repeats, inspect container health, database connectivity, and the partition error.                                           |
| HTTP 503 from observation estimates.          | Coverage is unknown while the index is unreachable or incomplete. Retry after the indicated delay and use loaded imagery meanwhile. If it repeats, check database connectivity and the index status. Never mark a partial index complete to clear an error.                                        |
| HTTP 502 from Gaia or AllWISE overlays.       | Gaia already tries its partner mirror. Wait, toggle the layer, and try a smaller view. A catalog outage does not affect SPHEREx imagery.                                                                                                                                                           |
| Spectrum capacity, timeout, or archive error. | A 503 means the runtime, a 502 the archive, and a 429 a busy slot. Wait a minute and plot again, with a shorter date range after a timeout. Failures and incomplete measurements are not cached.                                                                                                   |
| Exit code 143 during a rollout.               | Expected during an update. Leases and supervision recover interrupted work. Investigate repeated exits outside a planned rollout.                                                                                                                                                                  |

Startup and health failures other than capacity or restarts stop supervision after three in a row, and the visitor retries the request. Health and wake calls time out after 10 seconds, and a spectrum has 270 seconds including startup. Logs hold failure categories without connection strings or provider responses: expected capacity and restart events are warnings, and terminal failures are errors. See [ADR 0102](../../docs/decisions/0102-bounded-container-recovery.md).

## Observation Metadata Index

The index holds observation metadata only, never images. It lives in three `spherex_` tables and the `spherex_observation_bounds` R*Tree, which triggers keep in step with `spherex_observations`. The Drizzle schema does not include the R*Tree and its triggers, so preserve them in future migrations. Queries are in `sky_index.py`; see the [SQLite standards](../../docs/references/standards.md#d1-and-sqlite).

### Running It

- Every Monday at 00:00 UTC, a cron on each deployed stage checks for missing, unfinished, or six-day-old metadata and starts one batch of at most ten pages and 600 seconds in the `index` container. Overlapping ticks join the running batch. See [ADR 0109](../../docs/decisions/0109-weekly-scheduled-observation-indexing.md).
- `just start` has no cron. Trigger the scheduled handler by hand, and repeat it to resume from the saved checkpoint:

  ```sh
  curl http://localhost:3000/cdn-cgi/handler/scheduled
  ```

- Every batch first checks the example targets in `benchmark-sources.json` and their sibling detectors, so the suggested regions have dates soon after a reset. See [ADR 0096](../../docs/decisions/0096-prioritize-example-observation-metadata.md).
- `observation_index.py` also accepts `--prefix`, `--sources`, `--loop`, and `--workers` (1–16 header readers, eight by default). They need the data bridge, so they run only inside the container, and no recipe exposes them.

### How It Scans

- Each page lists at most 250 objects, and the page and its cursor commit together. A new or changed file costs one 64 KiB read conditioned on its ETag; an unchanged one reuses its metadata.
- The first scan of a partition is visible as incomplete data. A refresh builds a replacement scan and swaps it in only when it finishes.
- A failed page keeps its cursor and the published scan, records the reason in `error`, and cools down for five minutes so other partitions can continue. An explicit `--prefix` retries at once. A permanently invalid object can block its partition until an operator acts. Never mark an unfinished scan complete by hand.
- `--sources` reads a JSON array of 1–1,000 S3 keys and publishes their verified headers into unfinished scans, flagged `index_seeded`. The catalog stays incomplete, and normal scanning confirms or removes the seeds. It runs once and cannot be combined with `--loop` or `--prefix`. See [ADR 0084](../../docs/decisions/0084-explicit-observation-source-bootstrap.md).

### Checking Its Status

```sql
SELECT release, count(*) AS partitions,
       count(*) FILTER (WHERE published_scan IS NOT NULL AND scanning IS NULL) AS finished
FROM spherex_partitions GROUP BY release;
SELECT prefix, cursor IS NOT NULL AS resumable, error
FROM spherex_partitions WHERE error IS NOT NULL;
```

`complete` requires both release listings and every finished partition to be at most seven days old. `published` counts partitions with visible metadata, including unfinished ones. Matches found during a scan are usable but can omit exposures, and an empty answer from an incomplete or stale index means unknown coverage. An object whose ETag changed must be indexed again before processing.

## Source Cache

- Source cutouts and their SHA-256 hashes are reused from `.tmp/atlas-cache/`, up to 2 GiB, with the least recently used removed first. The key covers the source revision, field geometry, and processing version, and a hit is checked against its size and hash. Container storage is disposable.
- FITS sections also share an in-memory block cache of four 1 MiB blocks for each of the four most recent sources, 16 MiB in total. FITS arrays and the request's input budget are separate.

## Atlas Products

Region assets are grouped by region and by a 24-character version derived from the request and its inventory. See [ADR 0063](../../docs/decisions/0063-region-storage-prefixes.md).

```text
regions/<region-id>/<version>/sources/<assessment-id>/source.fits
regions/<region-id>/<version>/sources/<assessment-id>/<wavelength>/fragment.fits
regions/<region-id>/<version>/snapshots/<snapshot-id>/aligned.fits
regions/<region-id>/<version>/snapshots/<snapshot-id>/a/...
regions/<region-id>/<version>/tiles/<sha256>.png
```

Assets are private. The app checks IDs, asset names, and membership in a committed generation before it reads one, and shared tiles stay within their version.

### Latest Valid Snapshots

A snapshot is a cumulative map, not a single exposure. Each pixel shows its newest valid source up to that day, earlier pixels stay visible under later holes, and `aligned.fits` keeps the observation time of every pixel. All dates of a generation share one display range, which changes the PNGs but never the FITS values. See [ADR 0099](../../docs/decisions/0099-inventory-wide-display-ranges.md).

### Spectral Products

`product_worker.py` runs the cube, RGB, and difference jobs in `spectral_products.py` and `calibrated_difference.py`. They share the pool, quotas, leases, and budgets with region jobs. Uploads go to `products/<product-id>/<lease-token>/` and become readable only when the job commits. A retry keeps its frozen inputs and usage but may read sources again. See [the specification](../../docs/references/specifications.md#on-demand-scientific-products).

- **Cube**: Keeps all 102 planes of the released DR1 tiles, two of which are blank on purpose.
- **RGB**: Uses three channels of a finished cube where all three have valid pixels.
- **Difference**: Subtracts two independent exposures after matching wavelength calibration, background, and PSF, and masks pixels outside the calibrated PSF zone. An empty result is valid and lists the reasons; the same inputs give the same answer, so choose other dates, another channel, or another position. Neighboring noise is correlated, and calibration, background, and PSF errors are not fully modeled.

## Candidate Detection

- A candidate search is its own product, bound to one published generation. `candidate_worker.py` checks the generation's inventory fingerprint and every source ETag, then extracts, links, and ranks sources, checks known objects, and renders cutouts. It never discovers new sources. See [ADR 0093](../../docs/decisions/0093-on-demand-candidate-searches.md).
- The run, its candidates, and the ready product commit together. A complete run, an incomplete run, and a skip for too few frames are results; other failures and limits can be retried and leave earlier evidence unchanged.
- Extraction and linking have 600 seconds, up to 150 frames, and up to 200,000 seeds. The known-object lookup and up to 180 seconds of cutouts have their own allowances, so a slow search cannot use up the time to publish. A ready job can therefore still lack cutouts.
- An unanswered known-object lookup is not a "no match". The search-size significance is a noise screen, not a false-discovery rate.
- [ADR 0100](../../docs/decisions/0100-uncertainty-aware-motion-candidates.md) and the [accuracy study](../../docs/references/motion-candidate-accuracy.md) describe the detector and its benchmark. Synthetic evaluation helpers are in [`candidate_evaluation.py`](../../tests/helpers/candidate_evaluation.py).

### Candidate Exposure Cutouts

The first 200 candidates each get one private PNG strip of at most 12 exposures and 640 pixels per frame, on a fixed north-up grid with one brightness stretch. Missing evidence is marked unavailable. See [ADR 0058](../../docs/decisions/0058-candidate-exposure-cutouts.md).

## On-Demand Spectrum

`spectrum.py` measures one position in every DR1 and QR3 exposure that covers it, by PSF-fitting photometry, and writes nothing. It is the one public GET that reads raw FITS. It reads 21 x 21 pixel sections of at most 120 exposures, and it is bounded by two spectra per container, a 125-day span, 20 uncached requests per minute per visitor, and a one-hour edge cache. See [ADR 0074](../../docs/decisions/0074-on-demand-spectrum-in-container-server.md) and [the specification](../../docs/references/specifications.md#on-demand-spectrum).

- More than 120 matching exposures return 400 with advice to shorten the range, never a cut-off spectrum. A third simultaneous spectrum gets 429.
- Every discovered exposure counts once: as a point, `masked`, `edge`, or `failed`. `covering` is always their sum.
- A reply with a failed read or `index_complete: false` is not cached.
- The site answers 503 "updating" until the container runs the matching engine.
- To test the real image, run `docker build -f src/backend/Dockerfile -t skywander-worker-spectrum .`, start it with `-p 18080:8080 -e SKYWANDER_DATA_URL=http://127.0.0.1:1`, and request `/spectrum`. A spectrum of 46 exposures took about 60 seconds on a laptop.

### FLAGS Mask

`BAD_BITS` in `spectrum.py` is the imagery mask `QUALITY_BAD_MASK` in `inspect_fits.py` plus bit 23 and minus bit 29, on purpose, and `tests/test_spectrum.py` pins that difference.

- **Bit 23**: The QR3 FLAGS header, read from an `l2b-v27` exposure on November 14, 2026, names it `GHOST_FPA`, light from a bright source on another detector. Ghost light adds directly to a measured flux, so the spectrum masks it, as both masks do for bits 22 and 24. Imagery keeps it to avoid holes.
- **Bit 29**: The same header does not define it, so leaving it out changes nothing for current QR3 data. Revisit this if a later release defines it.

The 5% systematic error and the scatter figures were measured with this exact mask.
