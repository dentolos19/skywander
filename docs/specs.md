# Space Tekong specifications

## On-Demand SPHEREx Regions

**Status**: Deployed on November 10, 2026 at 15:59:04 UTC. The first production request reached Ready on November 11 at 00:06:48 Singapore time with 16 processed observations and one published snapshot; browser display and five-worker concurrency remain unverified. See the [deployment record](deployment.md), [research and implementation plan](on-demand-spherex-plan.md), [ADR 0035](adr/0035-on-demand-spherex-regions.md), workflow-removal decision in [ADR 0037](adr/0037-remove-actions-image-pipeline.md), and worker runtime in [ADR 0038](adr/0038-cloudflare-region-worker.md).

- The Analysis panel selects a square TAN region by sky click/tap or Enter at map center, with editable coordinates, angular width, dates, and wavelength. Escape cancels selection. Default width is 0.3° and the initial date range is July 23, 2026, inclusive in UTC.
- Discover matching observations from the fixed union of `spherex_qr3` and `spherex_qr3_deep` using IRSA SIA2, read anonymous FITS sections from NASA S3, and reuse Python calibration, quality masks, reprojection, and HiPS publication. Deduplicate the same FITS object and processing revision across collections. The request's `collection` field denotes the QR3 release family; its identity includes both queried collections. Cached products use the private Neon S3-compatible `main` bucket; uncached work can take minutes. See [ADR 0052](adr/0052-private-main-bucket.md).
- Requests allow widths from 0.05° to 1°, up to 31 inclusive UTC days, and `0.910um` or `0.931um` on a 6.2-arcsecond grid. Discovery is limited to 1,000 unique source revisions across the union; individual collection responses also enforce a conservative row limit. Per-request input and output budgets are 8 GiB and 2 GiB, respectively. An attempt is limited to 1,800 seconds, and a request can be claimed up to three times before explicit refresh. These are cumulative transfer bounds, not in-memory allocations. See [ADR 0047](adr/0047-region-work-budgets.md).
- The application reuses exact requests and records durable queue state. A fixed pool of up to five Durable Object-supervised Cloudflare Containers handles independent regions concurrently, one request at a time per container. Additional requests wait in Postgres until a slot is available. Inventory ETags, atomic `SKIP LOCKED` claims, lease fencing, and committed generation membership protect publication. Retry retains the frozen inventory and budgets; explicit refresh rediscovers while preserving the last good generation. Show distinct queued, discovering, reading, processing, publishing, ready, empty, failed, limited, and canceled states, identifying the source, input, output, or time limit when it is reached. See [ADR 0046](adr/0046-bounded-worker-pool.md).
- In SPHEREx Analysis, Regions sits beside Analysis and lists shared active requests, committed nonempty cached generations, and the most recently updated failed/limited/canceled requests without an account. The failed/canceled section is capped at 100. Show each active stage and available counts; selecting a request opens its progress, and selecting a cached entry opens its snapshots and timeline. Refresh the directory while analysis mode is mounted, including while its panel is closed. Layers → Cached Regions toggles highlighted published footprints. Actual valid-pixel coverage may be smaller. See [ADR 0040](adr/0040-public-region-directory.md) and [ADR 0042](adr/0042-public-region-cancellation.md).
- Same-origin anonymous cancellation is available for an active shared job in Regions and the selected Analysis panel. Atomically mark it `canceled` and revoke its lease; repeated cancellation or cancellation after a terminal transition leaves the current result unchanged. Preserve its inventory, counts, attempt count, and last good generation. Retry eligible failed, canceled, or limited work with the same frozen inventory and remaining budgets, subject to the three-attempt cap. Analysis also offers Refresh for limited work to explicitly rediscover and reset its per-request allowance. Retrying under an unchanged exhausted budget can reach that limit again. The worker parent notices lease revocation on its roughly 15-second polling cycle, with database delay and up to five seconds for termination before a forced stop.
- In production, same-origin mutations are limited to 10 new attempts globally per 24 hours and three per client per hour. Wake-only retries are separately limited to 20 globally per 24 hours and five per client per hour. A quota response includes `retry_at` and `Retry-After`; display its reset time in the visitor's local time. The per-client identifier is a day-scoped digest, and old quota entries are pruned on mutations. The trusted server build's `import.meta.env.DEV` disables only these rolling attempt and wake quotas in development. Source, byte, time, and per-request attempt limits remain enforced in both modes. See [ADR 0043](adr/0043-region-quota-scope-and-reset.md).
- The GitHub Actions image-generation workflow and automatic continuation are removed, and the hosted generation workflow was disabled on November 9, 2026. The fixed operator CLI and legacy asset routes were retired by [ADR 0044](adr/0044-retire-preprocessing-paths.md); inventoried obsolete production tables, rows, and objects were removed under [ADR 0053](adr/0053-retire-legacy-catalog.md).

Acceptance requires a real request and cache hit, two same-day regions without catalog collisions, at most five concurrent jobs with a sixth queued and subsequently claimed, truthful empty/error/limit states, wrap/pole/projection and accessible selection, preserved on-demand links, quotas and private asset boundaries, and recovery from cancellation, retries, stale leases, and publication failure. Cancellation cannot publish stale work or erase a last good generation. Development may skip rolling quotas only through the trusted server runtime while per-job bounds remain active. The [plan](on-demand-spherex-plan.md#focused-acceptance-checks) defines the focused checks and affected files.

## Resumable atlas processing

Analysis offers Retry for active jobs with no status updates for at least 120 seconds and queued jobs after 30 seconds. The API checks actual lease eligibility, so the stale-status hint cannot revoke a healthy lease. Terminal retry behavior and quotas remain unchanged.

The fixed-cell ingestion, moving-object workload, weekly comparisons, and automatic catch-up described by ADRs [0031](adr/0031-resumable-discovery.md)–[0034](adr/0034-bounded-atlas-cells.md) are historical. [ADR 0044](adr/0044-retire-preprocessing-paths.md) retires their entry points and legacy endpoints. The current on-demand worker instead resumes an individual request from its frozen inventory, cumulative budgets, and committed assessments; it retains WCS, quality, calibrated source processing, and immutable snapshot publication.

Historical migrations and ADRs remain preserved. Production migration removed seven preprocessing-only tables and their rows; inventoried obsolete source/snapshot rows and objects were removed separately during cutover. Existing committed on-demand generations and their assets must remain available.

## Goal and scope

Help a first-time visitor explore the sky, request real SPHEREx observations, and understand what a possible change does and does not show. A cumulative snapshot is not a single exposure or a confirmed moving-object detection.

The [challenge context](challenge.md) records the broader problem. [ADR 0035](adr/0035-on-demand-spherex-regions.md) defines on-demand regions, [ADR 0038](adr/0038-cloudflare-region-worker.md) the Cloudflare worker, and [ADR 0044](adr/0044-retire-preprocessing-paths.md) the retirement of fixed-field processing and legacy APIs. ADRs explain the choices; this specification records behavior, interfaces, data flow, and acceptance checks.

## Atlas viewer

Implementation identifiers use Atlas terminology: feature modules live in `src/lib/atlas/`, components use `Atlas` names, and CSS/DOM identifiers use `atlas-`. Existing URLs, observation keys, standard HiPS names, and historical records follow the [compatibility exceptions](standards.md#atlas-naming). Pipeline diagnostics and temporary work paths use atlas names without changing processing identities or database schema.

- Open in Free Exploration on a persistent Aladin Lite 3.8.2 ICRS map with a static DSS2 Color reference background served directly from the [MAST mirror](https://stpubdata.s3.us-east-1.amazonaws.com/mast/skybackgrounds/DSSColor/properties), following [ADR 0029](adr/0029-dss2-mast-mirror.md). Pan, zoom, grid, search, identification, and label layers remain usable without a SPHEREx catalog. Acceptance: reference imagery loads when the CDS hosts are unreachable and the MAST mirror is reachable.
- Default to the Aitoff (`AIT`) all-sky projection at 360°, following [ADR 0028](adr/0028-all-sky-default-view.md). Menu → Projection switches between All-Sky (Oval, `AIT`, maximum 360°) and Spherical (Circle, `SIN`, maximum 180°), following [ADR 0030](adr/0030-selectable-map-projection.md). Preserve the center, mode, imagery, and labels when switching. Retain a narrower field of view, clamping it to the selected projection's maximum; a fully zoomed-out view stays fully zoomed out. Reset uses the selected projection's widest view and the initial center. Shared URLs store `projection`, defaulting to `AIT`, and clamp `fov` to its maximum. Object searches without a known angular size retain their 3.6° framing limit. Acceptance: switch both ways, reload each shared URL, restore browser history, and reset and zoom out in both projections; the circle shows one hemisphere and the oval shows the whole sky.
- Switch between Free Exploration and SPHEREx Analysis from the main menu without changing the camera. Only SPHEREx Analysis shows region-request controls, Cached Regions, processing status, region outlines, snapshots, and the timeline. Free Exploration cancels region selection and skips or cancels SPHEREx viewer requests. Background processing continues in the container; returning to analysis restores the selected request and cutoff.
- Keep search beside the menu. Put Layers at the bottom-left, with Library beside it only in Free Exploration and Analysis and Regions beside it only in SPHEREx Analysis. Analysis opens the on-demand region request form; Regions separates Processing, Cached, and Failed / Canceled. Active shared jobs have Cancel controls in Regions and the selected Analysis panel. Layers, Library, Analysis, and Regions use shared panel positioning above the toolbar with their left edge aligned to the toolbar, independently of the selected button. Each panel is at most 384px wide and fits the viewport, with a header, a close control, and constrained scrolling. Analysis groups Sky Region, UTC observation dates, and Wavelength, and presents the selected request’s stage, observation progress, available dates, and recovery actions without raw byte-counter keys. Regions prioritizes Processing then Cached imagery, shows available date counts, and places failed/canceled history in an initially collapsed expandable section. Layers controls celestial labels and, in analysis mode, cached-footprint highlights.
- When explicitly opening a request from the form or Regions, center the camera on its coordinates and set its field of view to twice the requested width, with a 0.1° minimum. Passive status updates do not move the camera.
- Keep Identify Object and grid in the display controls. Reset and zoom sit at the bottom-right. Use custom accessible controls and opaque panel backgrounds. Place object details at the right of the map between the header and zoom controls, with viewport-constrained scrolling. Hide the native reticle and corner logo; retain Aladin credits and license links in About.
- With no selected on-demand request, show the reference sky until a region is loaded. Hide the timeline until published snapshots are available. A selected request uses its own region-scoped timeline. The slider selects published observation days and defaults to the newest date. Show a dot for every available date on a responsive line at most 32rem wide with small centered date labels. Keep the timeline directly over the map without a card, large date heading, or explanatory caption; at viewport widths up to 1152px, lift it above the bottom toolbar. Keep every available date labeled, using horizontal scrolling and minimum spacing when needed. Date dots participate in the slider’s pointer gesture so a drag can begin on any dot; keyboard selection keeps the selected date visible, and the slider announces its full date. Preserve dragging and keyboard selection, single-date behavior, and a persistent brightness scale across snapshot dates.
- Display the newest valid SPHEREx pixel available through the selected snapshot cutoff. Preserve older pixels underneath newer invalid areas. Cached Regions may outline requested footprints, but must not imply those outlines are valid-pixel coverage. Full-sky reference imagery does not imply full-sky SPHEREx coverage.
- Keep source-observation evidence and scientific snapshot metadata in their scoped APIs and cache. The viewer has no snapshot-details drawer or viewport-coverage estimator. Explain in About that each pixel may come from a different observation time and the cumulative image is not a single exposure or a confirmed detection.
- Keep the reference map navigable when catalog or snapshot imagery requests fail. Offer retry and an explicit unavailable state. Reuse loaded layers when returning to the same snapshot.
- About opens a separate dialog with app, Team Tekong, competition, scientific context, source, Aladin attribution, and license information.

## Celestial objects

- In Free Exploration only, show Library immediately beside Layers. Reuse the shared toolbar-aligned panel, constrained scrolling, and close control. List the bundled objects in the nine map-label categories, including all 88 constellations once each, with category counts, name/catalog-alias search, and 12 cards per page. Browsing remains independent of label visibility. Selecting a card closes Library and uses the existing search-selection behavior to center/frame the object and open its details. Changing to SPHEREx Analysis removes the Library and its open panel.
- Each Library card requests a lazy-loaded 320px color DSS sky preview from the fixed HTTPS STScI JPG service, with bundled RA/Dec in `POS`, an angular `SIZE` capped at 20°, and `ISIZE=320`. Constellation thumbnails show a central sky field; navigation retains the full bundled constellation framing. Include DSS/STScI attribution and a visible unavailable-image fallback while retaining the card action. These reference fields do not establish SPHEREx coverage or detection. See [ADR 0048](adr/0048-library-sky-previews.md). Acceptance: categories and aliases reach the whole bundle rather than eight typeahead results; pagination resets on filter changes; selection opens the right coordinates; images, errors, keyboard navigation, and panel bounds work on desktop and narrow viewports; Library is absent in analysis mode.
- Show up to eight bundled catalog suggestions while typing. Support click, tap, arrow keys, Enter, and Escape. Match names, Messier/NGC identifiers, and constellation abbreviations without case, accent, or catalog-spacing differences. Suggestions remain available when their layers are hidden.
- Resolve all 88 constellation names and three-letter IAU abbreviations locally, including Serpens Caput/Cauda and Corona Austrina. Frame the selected constellation without changing label visibility. Other submitted names use CDS Sesame.
- Identify the nearest SIMBAD object around a clicked position, or the map center with Enter while Identify Object is active. Use a 15-screen-pixel radius capped at 1°. Escape cancels lookup and closes object details.
- Let visible map labels open details without moving the camera. Ignore pan and pinch gestures and hidden or overlapping labels. Give the active Identify Object tool priority over label selection.
- Offer a master label toggle and independent Stars, Galaxies, Nebulae, Star Clusters, Supernova Remnants, Asterisms, Star Clouds, Double Stars, and Constellations toggles. Constellations controls both names and connecting figures. Labels follow the camera and avoid overlap; constellation and deep-sky labels take priority over stars.
- Use the bundled, pinned d3-celestial catalog and retain its BSD notice. The catalog covers named stars through magnitude 6, Messier and other bright objects, and all 88 constellations. It is not a complete object catalog.
- Show catalog facts, coordinates, magnitude when available, and source links in a themed details panel. Load Wikipedia summaries and up to four article images on demand. Keep the title and close control visible in scrollable mobile panels. Missing descriptions or images leave catalog facts usable.
- For bundled entries that share a name, match the selected name and exact catalog coordinates before name/alias fallback so each entry retains its own magnitude and category.

Known-object labels and lookups provide reference information. They do not detect objects or motion in SPHEREx images. Automated candidates are a separate analysis feature; see [Candidate detection](#candidate-detection).

### Detection and comparison status

Known celestial-object labels and lookups are reference information. The on-demand snapshot shows newest-valid pixels from potentially different observation times; the image itself does not detect objects or motion. Earlier individual-frame and weekly-comparison interfaces are historical and have been retired under [ADR 0044](adr/0044-retire-preprocessing-paths.md).

### Candidate detection

**Status**: Implemented and tested locally on November 12, 2026; not deployed. Decisions: [ADR 0054](adr/0054-request-scoped-candidate-detection.md) (detection), [ADR 0055](adr/0055-generation-scoped-candidate-catalog.md) (storage and API), [ADR 0056](adr/0056-time-boxed-known-object-lookup.md) (known objects). The stages and statuses come from [ADR 0035](adr/0035-automated-candidate-detection.md). Dated results are in the [development notes](development.md#candidate-detection-on-real-regions-november-12-2026).

A candidate is a possible moving source that needs investigation. Every label, panel, pop-up, and API response says so; nothing is called a discovery.

Worker behavior:

- Imagery assessment and publication assets use the original narrow-band quality rules. Optional detection does not upload frames or retain extra private source objects. After snapshots, a supervised subprocess derives full-band frames from the frozen inventory's newest revision per exposure, reusing the verified local source-cutout cache and reacquiring evicted or off-band cutouts only inside the detection budget. Each frame has all calibrated wavelengths on the request grid, the snapshot per-pixel quality mask, and a mask of `OVERFLOW`/`OUTLIER` pixels. It never becomes a snapshot input. See [ADR 0057](adr/0057-isolated-candidate-work.md).
- The subprocess runs extraction, association, ranking, and validation. Stationary groups must have insignificant fitted motion over their full time span before registration or removal. Link seeds may span any distinct exposure times, so significant accumulated motion is retained. Seed allocation stops at 200,000 pairs; any bounded clustering fallback makes the search `incomplete`, including when no clusters survive.
- Run outcomes: `complete`; `incomplete` with reason `frame_limit` when more than 150 inventoried exposures exist (the earliest 150 are examined), or `seed_limit` when linking is bounded; `skipped` with reason `too_few_frames` (fewer than three usable exposures), `time_limit`, or `input_bytes_limit`; `failed` with reason `error`. Each summary has a plain-language `message`, `frames_available` (inventoried exposures), and `frames_used` (usable exposures searched). Detection has at most 600 seconds including subprocess startup, with 120 seconds reserved from the attempt for publication. The parent kills and reaps the detector at the deadline, including native-library work. It is not run for an empty generation.
- Only a lost lease propagates from optional detection. Other errors produce a `failed` run and leave the imagery publishable. Cancellation or a worker crash terminates the job's process group on Linux/macOS. Windows uses `taskkill /T /F` while its parent is alive; cleanup after a parent crash remains unverified on Windows.
- Known objects: after linking, JPL Small-Body Identification lookups cover the exposures of `eligible_for_review` candidates, whole tracks first, up to 12 exposures and 240 seconds, using the exact headers from each detection cutout. Each request has a total wall-clock timeout across connect, retries, and streamed response reads; an unfinished read cannot delay returning the lookup result. `known_match.check` is `matched`, `no_match`, or `not_completed`. A `not_completed` candidate adds a soft warning and may carry `possible_name`; `name` is set only for `matched`. The run summary's `known_lookup` reports `complete`, `partial`, `unavailable`, or `not_needed`.
- Evidence stores each detection's sky position, time, SNR, wavelength, and flags; the fitted path in sky coordinates per exposure; the three most deviant features in words; every rule with its value; warnings; and the known-object result.

Storage and API:

- `atlas_candidate_runs` (one per searched generation) and `atlas_candidates` are written in the generation's fenced transaction. A candidate-storage error records a `failed` run without rolling back the generation.
- `GET /api/sky/region-requests/<request-id>/candidates?snapshot=<uuid>` returns `{ run, notice, candidates }` for one generation: the published one, or the one containing `snapshot`, preferring the published generation. `run` is `null` when that generation was never searched. At most 200 candidates are returned, by priority, then anomaly score.

Viewer:

- In SPHEREx Analysis, the selected region's candidates are drawn on the Aladin map: one marker per detection and a line along the fitted path across the detected span, coloured by status. Layers → Candidates toggles them. They redraw when the request, generation, or snapshot changes and are absent in Free Exploration.
- Clicking or tapping a marker or trajectory selects the candidate and opens a compact pop-up anchored to its middle detection. Region selection and Identify Object take priority; a candidate takes priority over a label beneath it. Escape or the close control dismisses it. The pop-up follows the camera and hides while its anchor is off-screen.
- The pop-up shows the status label and notice, the ranking model with its score and percentile, the other model scores, the explanation phrases, every validation rule with pass/fail/not-met and detail, warnings, the known-object result with exposures checked, and observation details (detections, exposures searched, time span, SNR range, wavelength range, speed, significance, χ²/dof, reference position).
- The Candidates panel, beside Regions, states the run outcome and message, lists candidates, and can include those with insufficient evidence. Selecting one flies to it and opens the pop-up. It distinguishes "not searched", "skipped", "failed", "incomplete", and "searched with no candidates".
- A candidate whose known-object check is `not_completed` is labelled "Unverified candidate", never "Unassociated candidate".
- The `candidate` URL parameter restores the selected candidate.

Verify detection, run outcomes, lookup states, and detection frames in [test_candidates.py](../tests/test_candidates.py); the API in [candidates.test.ts](../tests/candidates.test.ts); hit-testing in [candidate-layout.test.ts](../tests/candidate-layout.test.ts). Acceptance also requires real-data runs, recorded with dates in the development notes; synthetic tests alone do not establish it.

### Object exploration modules and validation

Implement [ADR 0009](adr/0009-custom-celestial-object-exploration.md) through `src/components/atlas-map.tsx` and `src/components/atlas-object-details.tsx`. Keep bundled coordinates and categories in `src/lib/atlas/labels.ts`, constellation names and figures in `constellations.ts`, suggestion matching in `suggestions.ts`, CDS Sesame/SIMBAD lookups in `objects.ts`, and Wikipedia enrichment in `object-info.ts`, all under `src/lib/atlas/`.

`src/components/atlas-library.tsx` reuses that catalog through `src/lib/atlas/library.ts`, which assembles category entries and constructs fixed-host DSS preview URLs. Reuse suggestion matching with an explicit unlimited result count for Library filtering; typeahead retains its eight-result default. Library category, filter, pagination, and open state are temporary UI state. The pipeline and public app APIs are unchanged.

- Pin d3-celestial data to commit `7e720a3de062059d4c5400a379146a601d9010e0` and retain `public/licenses/celestial-BSD-3-Clause.txt`. Serpens has separate Caput/Cauda label positions.
- Use `label-layout.ts` for overlap avoidance and text hit targets. Hidden or overlapping labels cannot open details, and active identification takes priority. Preserve click/tap selection without treating pan or pinch as a label selection.
- Persist the nine categories through `labels`. Expand legacy `objects` into galaxies plus the six former Other categories, and `other` into those six categories. Object selection and open panels remain temporary state.
- Validate external JSON with Effect Schema. Bound object lookups to 15 seconds and Wikipedia requests to 5 seconds. Omit trace headers on cross-origin requests and abort when the selected object changes or closes. Omit unrelated or disambiguation articles; retain catalog facts when enrichment fails.
- Keep descriptions, captions, source links, and up to four gallery images in the shared shadcn Scroll Area. Constrain its viewport to the desktop and mobile panel height limits, keep the themed vertical scrollbar visible when content overflows, and prevent scroll chaining to the map. Keep the title and close control visible while scrolling. Verify that wheel and keyboard scrolling reach the footer links without a second native scrollbar.

Verify categories and legacy links in [label tests](../tests/labels.test.ts), framing in [constellation tests](../tests/constellations.test.ts), matching in [suggestion tests](../tests/suggestions.test.ts), hit targets in [layout tests](../tests/label-layout.test.ts), and provider validation/failure handling in [lookup](../tests/objects.test.ts) and [enrichment tests](../tests/object-info.test.ts). Browser checks must cover keyboard, touch-sized layouts, scrolling, hidden labels, and selection priority.

On October 15, 2026, local headless Chromium checks at 1280×800 and 390×844 verified the themed object-panel scrollbar, wheel and keyboard scrolling, sticky title and close button, footer access, panel bounds, and Escape focus restoration. Article and image responses used test fixtures. Physical-device touch and production rollout were not checked.

## Latest Valid Atlas Snapshots

Implement region-scoped cumulative snapshots from [ADR 0035](adr/0035-on-demand-spherex-regions.md). For a selected request, default to its newest published snapshot. A discrete Slider selects observation days; pointer dragging previews and commits on release. Keyboard and touch use the same control. Submit another region request to choose a different wavelength. Without selected published imagery, show the reference sky without an empty timeline.

For each assessed day, apply accepted source fragments in exact observation-time order, replacing a pixel only with a newer valid source. Preserve earlier valid pixels in later holes and retain per-pixel UTC observation time in `aligned.fits`. Missing pixels remain transparent, and no cutoff includes a future source. Snapshot-specific residual registration and motion detection are not claimed.

Store immutable snapshots and source evidence in `atlas_snapshots`, with assets in private bucket `main` under `<atlas-version>/snapshots/<snapshot-id>/` and content-addressed PNG tiles. Upload assets before committing their rows. A new request generation becomes visible only after a lease-fenced commit; failures, cancellation, and empty refreshes retain the last good generation. Metadata and tile routes require membership in a committed on-demand generation, including for historical revisions of an on-demand request. Legacy preprocessed snapshots are not served by the app; inventoried production legacy data was removed at cutover.

## Shared URLs and interfaces

Historical shared links retain their complete generation's available dates. The viewer searches for the exact selected snapshot ID before falling back to its cutoff timestamp. A generation provides one daily entry for the chosen wavelength. See [ADR 0051](adr/0051-generation-scoped-timelines.md).

| Interface                                                    | Contract                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Map URL                                                      | `mode`, `region`, `request`, `snapshot`, `candidate`, `freq`, `ra`, `dec`, `fov`, `projection`, and `labels` restore the selected on-demand region, exact snapshot, selected candidate, camera, and labels. Legacy frame-pair values are ignored.                                             |
| `/api/sky/regions`                                           | `POST` accepts coordinates, width, inclusive UTC dates, and wavelength; `GET` returns paginated published `regions` and sanitized active `processing` and recent `failed` requests.                                                                                                           |
| `/api/sky/region-requests/<request-id>`                      | `GET` returns state, counts, a sanitized outcome, current generation, and published snapshot summaries.                                                                                                                                                                                       |
| `/api/sky/region-requests/<request-id>/retry` and `/refresh` | Same-origin `POST` retries eligible failed, canceled, or limited work, wakes queued or expired active work, or explicitly rediscovers. Missing or incompatible processing versions return 409 with Load Region guidance. Production quota failures include `retry_at` and `Retry-After`.      |
| `/api/sky/region-requests/<request-id>/cancel`               | Same-origin anonymous `POST` atomically cancels active work and revokes its lease. Terminal requests remain unchanged; repeated requests are idempotent.                                                                                                                                      |
| `/api/sky/region-requests/<request-id>/observations`         | `GET` paginates sanitized source evidence using `offset`, with optional `generation` or `snapshot` scope. Snapshot scope returns only revisions used by that snapshot.                                                                                                                        |
| `/api/sky/region-requests/<request-id>/candidates`           | `GET` returns one generation's detection run, a non-discovery notice, and up to 200 candidates; optional `snapshot` selects the generation. See [Candidate detection](#candidate-detection).                                                                                                  |
| `/api/sky/map/catalog?request=<uuid>&snapshot=<uuid>`        | Returns one complete committed generation: current by default; with `snapshot`, prefer current if it contains that ID, otherwise the newest matching historical generation. Never append a historical row to a different generation. See [ADR 0051](adr/0051-generation-scoped-timelines.md). |
| `/api/sky/snapshots/<snapshot-id>`                           | Returns metadata and app-owned layer URL for a snapshot in a committed on-demand generation.                                                                                                                                                                                                  |
| `/api/sky/tiles/<snapshot-id>/<resource>`                    | Streams validated, authorized immutable on-demand snapshot assets from private storage.                                                                                                                                                                                                       |

The old groups, observations, manifest, individual-frame, weekly-map, and comparison-HiPS endpoints are retired. Their old app URLs no longer serve imagery. Object details and markers remain temporary UI state.

## Data pipeline

```text
Viewer request → durable Postgres queue → Cloudflare Container Python worker
    → IRSA SIA2 general + deep discovery → anonymous public S3 FITS sections
    → native spectral/quality masks → bounded TAN reprojection
    → latest-valid daily snapshots → private main FITS/HiPS assets
    → full-band detection frames → candidate detection and validation
    → lease-fenced committed generation with its candidate run → request-scoped app APIs
```

The worker entry point is `src-worker/worker.py`. Its source, byte, time, and attempt limits, plus retry/cancel behavior, are specified in [On-Demand SPHEREx Regions](#on-demand-spherex-regions) and the [pipeline guide](../src-worker/README.md#on-demand-worker).

Each private `GET /health` response reports whether that worker is busy, whether queued or expired-lease work is claimable, and the next unexpired lease expiry when present. Supervisors check active work every 30 seconds without a fixed queue-lifetime cutoff, and stop after three consecutive startup or health failures. Failed wake RPCs try unused slots without exceeding the five-slot pool. See [ADR 0049](adr/0049-active-worker-supervision.md). An idle supervisor can schedule a token-guarded check at the earliest lease expiry within a 150-second recovery window, then stops its container immediately; the SDK's two-minute inactivity timeout remains a fallback. Consume internal health and wake response bodies so idle container accounting can release them. The pool uses fixed slot identities and the existing queue; it requires no new database migration.

Assess each source only against the request's frozen inventory. Validate cloud location, ETag, FITS units, celestial and spectral WCS, quality flags, variance, and observation date. Preserve native wavelength selection per pixel; reject unusable samples instead of filling holes. Reprojection propagates variance, and a field with no usable pixels finishes as empty rather than complete imagery. Source and snapshot metadata retain observation times and scientific warnings; zodiacal-light backgrounds are not subtracted.

Read remote FITS sections through an ETag-keyed source block cache with 1 MiB blocks, at most four per source, and at most four sources retained. The 16 MiB per-container bound applies to cached blocks rather than total worker memory or the per-request input budget. See [ADR 0034](adr/0034-bounded-atlas-cells.md) and the [source cache guide](../src-worker/README.md#source-cache).

Python and the request API share `src-worker/processing-version.json`; increment its version when calibration, quality, reprojection, or snapshot algorithms change. Version 6 adds optional full-band candidate analysis and candidate runs ([ADR 0054](adr/0054-request-scoped-candidate-detection.md)); version 5 introduced persisting `processing_version` in new request parameters and inventories. The retry/refresh API rejects missing or incompatible versions with HTTP 409 and directs the visitor to Load Region; the worker rejects them before reusing assessments or producing imagery. Legacy parameter decoding remains supported for historical reads. Drain older worker versions before admitting jobs for a different scientific version, including the version-6 transition; mixed-version queue routing is not implemented. Requests use a version/inventory-specific namespace, preserving existing on-demand generation IDs. See [ADR 0050](adr/0050-versioned-region-jobs.md).

### Observation catalog and source contracts

The former fixed individual-observation catalog and its reader endpoints have been retired under [ADR 0044](adr/0044-retire-preprocessing-paths.md). The production migration dropped `atlas_observations`; inventoried obsolete storage objects were removed. Current request source evidence and assessment rows are scoped to the committed on-demand generation; public responses contain sanitized observation information, not private object keys or raw FITS headers.

### Moving-object regions

The fixed moving-object processor, JPL prediction generation, observation-pair viewer, and associated routes are retired under [ADR 0044](adr/0044-retire-preprocessing-paths.md). Earlier decisions [0022](adr/0022-moving-object-regions.md), [0024](adr/0024-anchor-relative-registration.md), and [0025](adr/0025-moving-frame-retries.md) remain historical. Inventoried obsolete production rows and objects were removed. Current request-scoped motion candidates and their bounded JPL checks are specified separately under [Candidate detection](#candidate-detection).

### Weekly atlas and HiPS contracts

The former fixed weekly mosaic and comparison workflow and its weekly-map/HiPS comparison endpoints are retired under [ADR 0044](adr/0044-retire-preprocessing-paths.md). Production migration removed their unused tables; inventoried obsolete assets were removed separately during cutover. [ADR 0008](adr/0008-weekly-sky-map.md) preserves the earlier decision.

The current on-demand worker retains the HiPS tile projection and sparse transparent coverage needed to render immutable request-scoped daily snapshots. It does not recreate a weekly comparison product.

### Atlas table names

Historical migrations, including the [October 17 rename](../migrations/20261017083935_renamed_atlas_tables/migration.sql), remain preserved. The [cleanup migration](../migrations/20261110154457_retire_preprocessing_tables/migration.sql) removed `atlas_bookmarks`, `atlas_comparisons`, `atlas_discovery_windows`, `atlas_frame_retries`, `atlas_mosaics`, `atlas_observations`, and `atlas_refreshes` in production. It retains the five on-demand `atlas_regions`, `atlas_region_requests`, `atlas_region_generations`, `atlas_sources`, and `atlas_snapshots` tables. See [ADR 0053](adr/0053-retire-legacy-catalog.md).

### Atlas storage buckets

Use private `main` for on-demand source cutouts, aligned FITS, snapshots, and HiPS tiles, with version directories at the bucket root. The app validates a published snapshot and its asset membership before reading a private object. Never fall back to a different bucket or return private storage keys or credentials. Before removing `atlas`, copy any assets belonging to committed on-demand generations to identical keys in `main` and verify them; remove obsolete preprocessing objects only during the coordinated cutover. See [ADR 0052](adr/0052-private-main-bucket.md).

[ADR 0013](adr/0013-dedicated-atlas-bucket.md), [ADR 0016](adr/0016-strict-storage-buckets.md), and [ADR 0017](adr/0017-root-atlas-keys.md) record the prior storage decisions. The [pipeline guide](../src-worker/README.md#atlas-products) defines current object paths.

### Publication sessions and failure handling

Implement [ADR 0010](adr/0010-session-bound-pipeline-publication.md) in `src-worker/database.py`. For Python ingestion only, convert a Neon `-pooler` hostname to the corresponding direct hostname while preserving credentials and connection parameters. Leave direct Neon and other hosts unchanged. Use one autocommit session with dictionary rows.

Run `SELECT 1` every 30 seconds only when the session is idle. Leave active transactions and rollback to the processing thread. Stop the heartbeat when processing exits. On connection loss, close the session and propagate the failure without reconnecting. Skip advisory unlock queries on a closed connection so cleanup preserves the original error. A new run resumes from committed assessments.

Verify hostname conversion and preserved parameters, idle heartbeat cleanup, active-transaction handling, and original-error propagation in [database tests](../tests/test_database.py). Local integration checks exercise idle-session expiry, lock exclusivity, and terminated sessions. The October 11 production workflow verified source assessment without a session failure. That successful batch does not establish weekly publication; inspect the backlog and ready-comparison counts separately.

### Deployment and generation workflows

[ADR 0027](adr/0027-migrate-before-deployment.md) retains the Worker deployment recipe: `just deploy` builds, validates the selected environment file, applies migrations, and uploads the Worker. A failed migration prevents upload; a later upload failure does not undo a completed migration. Compose startup and teardown skip Docker when `CI=true`.

The GitHub Actions image-generation workflow was removed and was disabled remotely on November 9, 2026. The fixed-field CLI was subsequently retired under [ADR 0044](adr/0044-retire-preprocessing-paths.md). Operators may drain already queued on-demand requests with `just worker` or process one with `just worker-once`. The Cloudflare Container is the request-driven production worker; the on-demand release was deployed on November 10, 2026. See the [deployment record](deployment.md).

### Automatic ingestion catch-up

The previous fixed-field GitHub Actions continuation described in [ADR 0011](adr/0011-automatic-pipeline-catch-up.md) is retired by [ADR 0037](adr/0037-remove-actions-image-pipeline.md) and [ADR 0044](adr/0044-retire-preprocessing-paths.md). The current worker reclaims eligible leases and resumes a request with its frozen inventory and remaining budgets. Canceled, failed, or limited requests require an eligible retry; no legacy automatic workflow is launched.

## System and operations

| Part                                                          | Responsibility                                                                                                                                                                             |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| TanStack Start, React, TypeScript, Effect, Cloudflare Workers | Atlas viewer, public region directory and request APIs, scoped catalog, and private asset streaming.                                                                                       |
| Python scientific stack and Cloudflare Container              | Bounded on-demand SIA discovery, FITS calibration, WCS reprojection, latest-valid snapshots, and HiPS publication.                                                                         |
| Postgres                                                      | Durable region requests, leases, frozen inventories, completed generations, source assessments, snapshots, and candidate runs. Seven preprocessing-only tables were removed in production. |
| Private Neon `main` bucket; S3Mock locally                    | Private on-demand FITS and HiPS assets. Inventoried obsolete production objects were removed.                                                                                              |

The Cloudflare Deployment workflow remains separate from region processing. It writes the app secrets to the selected environment file, and `just deploy` validates the file and runs migrations before uploading the prebuilt Worker. The on-demand Container uses the same database and storage credentials through its private binding. The November 10 deployment succeeded; resource costs remain unverified.

## Team ownership

| Owner                             | Deliverable                                                                                              |
| --------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Jian Wei, data pipeline           | Discover and assess sources; preserve calibration, quality masks, and provenance for on-demand products. |
| Aryan, viewer                     | Region selection, shared job directory, timeline, responsive layout, and shared views.                   |
| Dennise, platform and integration | Worker deployment, Postgres migrations, private storage, failure recovery, and cost measurement.         |

All three review the end-to-end flow. Keep published imagery and its provenance complete before expanding sky coverage; candidate detection must never block or alter it.

## Acceptance and remaining validation

- A visitor can request a bounded region, see truthful processing/empty/failure/limit states, inspect observation evidence, and reopen a committed cached generation.
- Two same-day regions remain independent; exact on-demand snapshots and camera state survive shared URLs and refreshes.
- Cancellation, retry, lease expiry, and publication failure preserve the last good generation and cannot expose stale or partially published assets.
- Public production quotas, trusted development quota exemption, same-origin mutations, per-job budgets, and private storage boundaries retain their contracts.
- A region with three or more usable exposures reports a detection run; candidates and trajectories appear on the map for that region only, with a pop-up of scores, validation, and known-object results, and every outcome other than `complete` states its reason.
- Production browser imagery and timeline display, five-worker concurrency, physical-device gestures, broader scientific coverage, candidate detection in production, and operating costs require separate verification.

## Historical implementation notes

The original fixed-pair prototype, retained observation catalog, weekly comparison products, and fixed-cell generation are historical. [ADR 0044](adr/0044-retire-preprocessing-paths.md) removes their active frontend/API and command-line paths. [ADR 0053](adr/0053-retire-legacy-catalog.md) records cleanup while preserving historical migrations and decision records.

### Historical source and publication behavior

[ADR 0002](adr/0002-fits-fetched-on-demand-from-irsa.md) originally fetched FITS over IRSA HTTP without retaining raw sources. [ADR 0003](adr/0003-python-pipeline-separate-from-web-app.md) separated Python processing from the web application. [ADR 0004](adr/0004-r2-for-pipeline-outputs.md) used a mutable preview manifest. The current worker uses anonymous NASA S3 sections, a durable request catalog, and immutable private assets.

### Historical calibration and alignment

[ADR 0005](adr/0005-wcs-wave-interpolation-for-wavelength.md) recorded the original WCS-WAVE lookup, and [ADR 0006](adr/0006-wcs-reprojection-for-alignment.md) the original reprojection approach. Current on-demand processing retains native per-pixel spectral evaluation, quality masks, and bounded TAN reprojection. Historical seed-pair residuals do not establish scientific equivalence or motion detection. Dated earlier processing observations are retained in the [pipeline history](../src-worker/README.md#automation-and-rollout).
