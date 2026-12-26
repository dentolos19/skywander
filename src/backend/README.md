# Backend

The Python backend processes SPHEREx data on demand. A request becomes a row in D1, the app wakes a Cloudflare Container, and the container works through the queue. It has no credentials: it reads NASA's public bucket anonymously and reaches D1 and the private R2 bucket through the Worker's [data bridge](../../docs/guides/development.md#data-bridge).

This page holds what to know before changing it. [Backend Operations](../../docs/guides/backend-operations.md) covers failures and the index, and the [Feature Specifications](../../docs/references/specifications.md) cover the science and the limits.

## On-Demand Worker

- **Queue**: Each container handles one region or product at a time. A job holds a lease, and the supervising process checks it about every 15 seconds, so a canceled job stops within that time.
- **Discovery**: All live IRSA queries must succeed, or their results are dropped and the index answers instead. Going over the source limit ends the job in either case. The 30-second deadline is checked between reads, so a slow connection can outlast it.
- **Wavelengths**: They are selected per pixel. An exposure that matched the search can still have no pixels at the chosen wavelength, and the worker then rejects it. Do not loosen the mask or show other wavelengths under the chosen range.
- **Exposure Previews**: They are made after the imagery, stop after 600 seconds, and leave 120 seconds to publish. They save progress at 2, 4, and 8 frames, and a failure does not affect the imagery.
- **Stopping**: The serve process exits with code 143 on SIGTERM. Without that handler, Python as PID 1 would ignore the signal and keep running, and billing, until the next rollout.

### Versions

| Version               | Where                                                      | Raise It When                                                                         |
| --------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `version`             | `processing-version.json`                                  | Calibration, quality, reprojection, snapshots, or a wavelength preset changes         |
| `candidate_version`   | `processing-version.json`                                  | The candidate detector changes                                                        |
| Image product version | `VERSION` in `product_worker.py` and `products.server.ts`  | Cube, RGB, or difference output changes                                               |
| Spectrum engine       | `ENGINE` in `spectrum.py`, `SPECTRUM_ENGINE` in TypeScript | The measurement or reply changes; also raise `CACHE_VERSION` in the `/spectrum` route |

The queue does not route between versions, and the worker refuses a job that names another version or none. Follow [Scientific Version Cutovers](../../docs/guides/deployment.md#scientific-version-cutovers). See [ADR 0050](../../docs/decisions/0050-versioned-region-jobs.md).

## Observation Metadata Index

The index is the fallback when live IRSA fails. It holds metadata only, never images, in the `spherex_` tables. See [ADR 0082](../../docs/decisions/0082-s3-observation-index.md).

- Each page of 250 objects commits together with its cursor. A new or changed file costs one 64 KiB read tied to its ETag, and an unchanged one reuses its metadata.
- The first scan of a partition is visible while incomplete. A later scan replaces the published one only when it finishes. A finished partition is first compared with the S3 listing, and scanned again only if a file changed.
- A failed page keeps its cursor, records the reason in `error`, and waits five minutes so that other partitions can continue.
- The index is complete only when both release listings and every finished partition are at most seven days old. Before that, matches are usable, but an empty answer means unknown coverage. Never mark a scan complete by hand.
- A query without a usable key reads all 1.6 million observations, and D1 then drops every request for a moment. Check new ones with `EXPLAIN QUERY PLAN`.
- Every batch first checks the sources in `benchmark-sources.json`, so the suggested targets have dates soon after a reset. See [ADR 0096](../../docs/decisions/0096-prioritize-example-observation-metadata.md).

## Atlas Products

```text
regions/<region-id>/<version>/sources/<assessment-id>/source.fits
regions/<region-id>/<version>/sources/<assessment-id>/<wavelength>/fragment.fits
regions/<region-id>/<version>/snapshots/<snapshot-id>/aligned.fits
regions/<region-id>/<version>/snapshots/<snapshot-id>/a/...
regions/<region-id>/<version>/tiles/<sha256>.png
regions/<region-id>/<version>/candidates/<run-id>/<candidate-key>.png
products/<product-id>/<lease-token>/...
```

Published rows point to these keys, so changing the layout breaks existing imagery. `<version>` is 24 characters derived from the request and its source list. See [ADR 0063](../../docs/decisions/0063-region-storage-prefixes.md).

Source cutouts are reused from `.tmp/atlas-cache/`, up to 2 GiB, after checking their size and hash. Container storage is lost on every restart.

## Candidate Detection

A search has 600 seconds to find and link sources. The known-object check and up to 180 seconds of cutouts have their own time, so a slow search cannot use up what publishing needs, and a finished search can still lack cutouts. The run, its candidates, and the finished product commit together. See [ADR 0093](../../docs/decisions/0093-on-demand-candidate-searches.md).

## On-Demand Spectrum

`spectrum.py` serves the one public GET that reads raw FITS, and it writes nothing. The site answers "updating" until the container runs the matching engine. Its flag mask differs from the imagery mask on purpose; see [FLAGS](../../docs/references/standards.md#spherex-flags-interpretation).
