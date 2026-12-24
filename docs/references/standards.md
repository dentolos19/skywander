# Engineering Standards

Rules that keep Skywander's data, science, and public promises intact, with the traps behind them. What each feature does is in the [Feature Specifications](specifications.md).

## Sky Viewer and Atlas Naming

- **Sky** names the general viewer: map, camera, labels, search, and Library, in `src/lib/sky/`. **Atlas** names SPHEREx imagery, requests, processing, and storage, in `src/lib/atlas/`.
- Public routes stay under `/api/sky/` for both, and table names, storage keys, and applied migrations keep their names.
- Fields shared with Python use snake_case.

## Requests and Errors

- Run every public route through `runResponse` or `runPublic`, and take origin checks, body limits, visitor keys, and edge caching from `src/lib/http.server.ts`. Private container endpoints extend `JsonHandler` in `src/backend/serving.py`. See [ADR 0106](../decisions/0106-shared-request-hardening.md).
- An error names the service that failed and what to do next. Never return a raw exception, provider HTML, a storage key, or an address.
- An outage, an overflow, or a partial answer means unknown. Never report it as an empty result, and never cache it. See [ADR 0103](../decisions/0103-preserve-database-query-outcomes.md).
- Reading a status, directory, image, or quota must never start, retry, or wake work.
- Fetch outside services from a fixed list of hosts without following redirects, limit the size and time, and check the answer before caching it. Escape catalog text before it reaches Aladin's popups, which render HTML.
- Visitor addresses are hashed with `ADDRESS_KEY`, because a plain hash of an IPv4 address can be reversed. See [ADR 0124](../decisions/0124-keyed-visitor-hashes.md).

## Caching

- Serve application images through `cachedImage`, which keeps them in the shared `images` cache. Check access first: only public, successful images may enter it. See [ADR 0072](../decisions/0072-shared-image-cache.md).
- Spectra and catalog overlays are data, so each has its own versioned cache key. Raise the version when the reply or the measurement changes.
- Published images are cached for a year and Library pictures for 30 days, so a change in how they are drawn needs a new URL.

## Publication

- Upload every asset before the rows that point to it, then commit the rows in one guarded batch. The guards check the job's lease and token, so a canceled or outdated worker publishes nothing. A failed attempt keeps the last good result. See [ADR 0112](../decisions/0112-d1-r2-and-data-bridge.md).
- A published result is immutable. Every snapshot, exposure, cutout, and product asset is served only after checking that it belongs to a published result, and private storage keys never leave the server.
- Region assets live under `regions/<region-id>/<version>/`. Writers and readers reject any other path. See [ADR 0063](../decisions/0063-region-storage-prefixes.md).
- Freeze the source list with its ETags when a job discovers it. Retries reuse the list and the limits already spent.
- Raise the matching version when an algorithm changes, and follow the [cutover steps](../guides/deployment.md#scientific-version-cutovers). [Versions](../../src/backend/README.md#versions) lists them.

## Containers

- Keep container start and stop calls outside `blockConcurrencyWhile`, which Cloudflare ends after 30 seconds. See [ADR 0102](../decisions/0102-bounded-container-recovery.md).
- Capacity and restart failures are retried for 15 minutes without using up an attempt or a public quota.
- A busy container stays supervised even when the queue cannot be read, and a lease held by another container is no reason to keep an idle one awake. See [ADR 0049](../decisions/0049-active-worker-supervision.md).
- Read the body of every health and wake reply. An unread body keeps the container counted as active.
- Eight region slots, `index`, and `spectrum` fill the limit of ten running containers. Their names are routing identities, so renaming one needs a cutover. See [ADR 0101](../decisions/0101-eight-region-slots-in-ten-container-pool.md).

## D1 and SQLite

- **Identifiers**: UUIDs are lowercase text.
- **Timestamps**: UTC ISO 8601 text with milliseconds, such as `2026-12-19T10:27:21.000Z`, which `strftime('%Y-%m-%dT%H:%M:%fZ','now')` writes. Comparing timestamps as text works only in this format.
- **JSON**: Stored as text. JSON `true` reads back as `1`.
- **Lists**: D1 allows 100 bound parameters and 100 KB per statement, so bind a list or bulk rows as one JSON value and expand it with `json_each(?)`.
- **Atomicity**: D1 has no interactive transactions or row locks. Send related statements as one batch, and stop it with a guard, `SELECT json(CASE WHEN <condition> THEN '1' ELSE 'guard failed' END)`. Claim work with one conditional `UPDATE ... RETURNING`, and protect longer work with a lease row in `atlas_locks`.
- **Upserts**: `INSERT ... SELECT ... ON CONFLICT` needs `WHERE true` after the `SELECT`. Never use `INSERT OR REPLACE`: it deletes the row without running the delete trigger that keeps the sky index correct.
- **Sky Index**: `spherex_observation_bounds` is an R*Tree kept in step by triggers. Both are hand-written SQL that the Drizzle schema does not show, so preserve them in migrations. A search uses the R*Tree for a rough box and then checks the exact cap.

## SPHEREx FLAGS Interpretation

- Imagery masks bits 0, 1, 2, 6, 7, 9, 10, 11, 14, 15, 17, 19, 20, 22, and 24 to 29. An exposure is rejected when more than 10% of its selected pixels are unusable.
- The spectrum masks bit 23 as well and leaves out bit 29, on purpose. Bit 23 (`GHOST_FPA`) is light from a bright source on another detector: it biases a measured flux, while masking it in imagery would only add holes. The QR3 header does not define bit 29, so revisit it if a later release does.
- The 5% error allowance of the spectrum was measured with exactly this mask.
- Flags are defined in the [SPHEREx Explanatory Supplement](https://irsa.ipac.caltech.edu/data/SPHEREx/docs/overview_qr.html).

## Python

- Give every function signature type hints.
- Make thresholds named constants at the top of the file, with the reason or the measurement behind them.
- Create an output directory before writing to it.
