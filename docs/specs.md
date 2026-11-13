# Space Tekong specifications

## On-Demand SPHEREx Regions

**Status**: Implemented locally on November 9, 2026; production deployment remains pending. See the [research and implementation plan](on-demand-spherex-plan.md), [ADR 0035](adr/0035-on-demand-spherex-regions.md), the workflow-removal decision in [ADR 0037](adr/0037-remove-actions-image-pipeline.md), and the worker runtime in [ADR 0038](adr/0038-cloudflare-region-worker.md).

- The Analysis panel selects a square TAN region by sky click/tap or Enter at map center, with editable coordinates, angular width, dates, and wavelength. Escape cancels selection. Default width is 0.3° and the initial date range is July 23, 2026, inclusive in UTC.
- Discover matching observations from the fixed union of `spherex_qr3` and `spherex_qr3_deep` using IRSA SIA2, read anonymous FITS sections from NASA S3, and reuse Python calibration, quality masks, reprojection, and HiPS publication. Deduplicate the same FITS object and processing revision across collections. The request's `collection` field denotes the QR3 release family; its identity includes both queried collections. Cached products use the private Neon S3-compatible `atlas` bucket; uncached work can take minutes.
- Requests allow widths from 0.05° to 1°, up to 31 inclusive UTC days, and `0.910um` or `0.931um` on a 6.2-arcsecond grid. Discovery is limited to 1,000 unique source revisions across the union; individual collection responses also enforce a conservative row limit. Per-request input and output budgets are 8 GiB and 2 GiB, respectively. An attempt is limited to 1,800 seconds, and a request can be claimed up to three times before explicit refresh. These are cumulative transfer bounds, not in-memory allocations. See [ADR 0047](adr/0047-region-work-budgets.md).
- The application reuses exact requests and records durable queue state. A fixed pool of up to five Durable Object-supervised Cloudflare Containers handles independent regions concurrently, one request at a time per container. Additional requests wait in Postgres until a slot is available. Inventory ETags, atomic `SKIP LOCKED` claims, lease fencing, and committed generation membership protect publication. Retry retains the frozen inventory and budgets; explicit refresh rediscovers while preserving the last good generation. Show distinct queued, discovering, reading, processing, publishing, ready, empty, failed, limited, and canceled states, identifying the source, input, output, or time limit when it is reached. See [ADR 0046](adr/0046-bounded-worker-pool.md).
- In SPHEREx Analysis, Regions sits beside Analysis and lists shared active requests, committed nonempty cached generations, and the most recently updated failed/limited/canceled requests without an account. The failed/canceled section is capped at 100. Show each active stage and available counts; selecting a request opens its progress, and selecting a cached entry opens its snapshots and timeline. Refresh the directory while analysis mode is mounted, including while its panel is closed. Layers → Cached Regions toggles highlighted published footprints. Actual valid-pixel coverage may be smaller. See [ADR 0040](adr/0040-public-region-directory.md) and [ADR 0042](adr/0042-public-region-cancellation.md).
- Same-origin anonymous cancellation is available for an active shared job in Regions and the selected Analysis panel. Atomically mark it `canceled` and revoke its lease; repeated cancellation or cancellation after a terminal transition leaves the current result unchanged. Preserve its inventory, counts, attempt count, and last good generation. Retry eligible failed, canceled, or limited work with the same frozen inventory and remaining budgets, subject to the three-attempt cap. Analysis also offers Refresh for limited work to explicitly rediscover and reset its per-request allowance. Retrying under an unchanged exhausted budget can reach that limit again. The worker parent notices lease revocation on its roughly 15-second polling cycle, with database delay and up to five seconds for termination before a forced stop.
- In production, same-origin mutations are limited to 10 new attempts globally per 24 hours and three per client per hour. Wake-only retries are separately limited to 20 globally per 24 hours and five per client per hour. A quota response includes `retry_at` and `Retry-After`; display its reset time in the visitor's local time. The per-client identifier is a day-scoped digest, and old quota entries are pruned on mutations. The trusted server build's `import.meta.env.DEV` disables only these rolling attempt and wake quotas in development. Source, byte, time, and per-request attempt limits remain enforced in both modes. See [ADR 0043](adr/0043-region-quota-scope-and-reset.md).
- The GitHub Actions image-generation workflow and automatic continuation are removed from this checkout, and the hosted generation workflow was disabled on November 9, 2026. Stored historical rows and objects remain, while the fixed operator CLI and legacy asset routes are retired by [ADR 0044](adr/0044-retire-preprocessing-paths.md).

Acceptance requires a real request and cache hit, two same-day regions without catalog collisions, at most five concurrent jobs with a sixth queued and subsequently claimed, truthful empty/error/limit states, wrap/pole/projection and accessible selection, preserved on-demand links, quotas and private asset boundaries, and recovery from cancellation, retries, stale leases, and publication failure. Cancellation cannot publish stale work or erase a last good generation. Development may skip rolling quotas only through the trusted server runtime while per-job bounds remain active. The [plan](on-demand-spherex-plan.md#focused-acceptance-checks) defines the focused checks and affected files.

### Region request guidance

**Status**: Implemented on branch `feature/region-explorer` and verified locally on November 10, 2026 (Windows 11, local Postgres and S3Mock, live IRSA); not deployed. Decisions: [ADR 0050](adr/0050-pre-submit-photo-count-and-time-range.md) (photo count and time range) and [ADR 0051](adr/0051-browser-comparison-and-display-tools.md) (comparison and display tools).

- **Use the current view:** Analysis offers "Use Current View" beside "Pick On Map". It copies the map center and sets the width to the current field of view, clamped to 0.05°–1°. When the view is wider than 1°, the control says "Zoom in to load SPHEREx (max 1°)" and leaves the form unchanged.
- **Coordinates:** a "Coordinates or Name" field accepts decimal degrees, sexagesimal text with RA in hours (for example `08h55m10.831s -07d14m42.53s`, `08:55:10.8 -07:14:42.5`, or `17 57 48.5 +04 41 36`), or an object name resolved through the existing CDS Sesame lookup (`resolveObject`). The result fills the decimal RA and Dec inputs, which remain editable, and previews the outline. Invalid ranges or minutes/seconds of 60 or more are treated as names; a failed lookup leaves the form unchanged. Parsing lives in `src/lib/atlas/region-guide.ts`.
- **Photo count before loading:** after the region, dates, and wavelength are valid, and without an exact cached match, the form waits 500 ms and calls `GET /api/sky/region-estimate` with the `RegionInput` fields as query parameters. The route validates them with `RegionInput` (400 on failure), returns `{"cached": true, "photos": null}` when a ready request has the same request hash, and otherwise runs one IRSA TAP sync query (`FORMAT=csv`), `SELECT COUNT(*) AS n FROM ivoa.obscore` for `obs_collection IN ('spherex_qr3','spherex_qr3_deep')`, `energy_bandpassname = 'SPHEREx-D1'`, `t_min` within the requested UTC days, and `INTERSECTS(s_region, CIRCLE('ICRS', ra, dec, size_deg/√2)) = 1` (IRSA rejects the reverse argument order), returning `{"cached": false, "photos": n}`. The IRSA call is bounded to 30 seconds (503 "Photo count unavailable." on failure) and responses carry `Cache-Control: private, max-age=300`. The route never starts work or uses quota. IRSA answered these counts in 4–24 seconds on November 10, 2026, so the form says "Counting public photos. This can take up to 30 seconds…" while it waits and gives up after 35 seconds.
- **Time range:** low = ⌈count × 6 s⌉ and high = ⌈count × 12 s + 60 s⌉, both rounded to whole minutes and shown as a range ("usually 2–5 minutes"). Zero photos shows "No public SPHEREx photos here for these dates" and keeps Load available. If the estimate fails, show "Photo count unavailable" and still allow loading. An exact cached match shows "Already loaded. It opens right away." During processing, once the time since the request was created passes the high end for its discovered count, show "This is taking longer than usual. It is still working."
- **Comparison tools (loaded region):** a **View** button beside Layers appears once a request's snapshot is shown. Date A is the timeline date; date B is chosen from the request's other published snapshots at the same wavelength, defaulting to the nearest earlier date (else later) and switching automatically if the timeline moves onto it. Date B loads as extra Aladin overlay layers after date A, so it sits on top. Modes: two-colour (A on colour map `tekong-red`, B on `tekong-cyan`, B additively blended), blink (A and B opacities swap every 700 ms), and fade (A at 1 − f, B at f). Single-date, blink, and fade views use Aladin's `native` colour map, which keeps PNG transparency; the red and cyan maps draw opaque, so two-colour mode shows black where date A has tiles but no photo. The panel names both dates with their coverage and warns when either covers under 10% of the region. Comparison resets when another request is opened. Code: `src/lib/atlas/display.ts` and `src/components/atlas-display.tsx`.
- **Display adjustments:** contrast from 100% to 800% (default 400%) applied as Aladin cuts that pivot on the sky grey level 12 of the published 0–255 PNGs: low = 12 − 12/g and high = 12 + 243/g for gain g, which gives 9 and 72.75 at the default. Stretch is linear, square root, asinh, or log. "Hide background noise" (0–40) raises the low cut. Invert is offered only without a comparison. Settings apply to every date layer, are client state only, and Reset restores the defaults.

Acceptance: the TAP count equals the worker's discovered count for the same request; empty regions are identified before submission; estimate failure does not block loading. A visitor can load a region from the current view, from sexagesimal input, and from an object name. In two-colour mode, a moving object present in both dates appears as a red and cyan pair while static stars stay white. Every adjustment preserves a black sky background at its default. Verify parsing, clamping, the estimate formula, and route validation with unit tests, and verify the modes in a browser against a locally processed region.

## Resumable atlas processing

The fixed-cell ingestion, moving-object workload, weekly comparisons, and automatic catch-up described by ADRs [0031](adr/0031-resumable-discovery.md)–[0034](adr/0034-bounded-atlas-cells.md) are historical. [ADR 0044](adr/0044-retire-preprocessing-paths.md) retires their entry points and legacy endpoints. The current on-demand worker instead resumes an individual request from its frozen inventory, cumulative budgets, and committed assessments; it retains WCS, quality, calibrated source processing, and immutable snapshot publication.

Historical database rows, object-storage data, migrations, and ADRs remain preserved. Their presence does not make old products available through the current app.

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

Known-object labels and lookups provide reference information. They do not detect objects or motion in weekly SPHEREx images. Automatic change detection and candidate ranking remain outside scope.

### Detection and comparison status

Known celestial-object labels and lookups are reference information. The current on-demand snapshot shows newest-valid pixels from potentially different observation times; it does not detect objects or motion. Automatic candidate detection and ranking remain outside scope. Earlier individual-frame and weekly-comparison interfaces are historical and have been retired under [ADR 0044](adr/0044-retire-preprocessing-paths.md).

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

Store immutable snapshots and source evidence in `atlas_snapshots`, with assets in private bucket `atlas` under `<atlas-version>/snapshots/<snapshot-id>/` and content-addressed PNG tiles. Upload assets before committing their rows. A new request generation becomes visible only after a lease-fenced commit; failures, cancellation, and empty refreshes retain the last good generation. Metadata and tile routes require membership in a committed on-demand generation, including for historical revisions of an on-demand request. Legacy preprocessed snapshots are retained in storage but not served by the app.

## Shared URLs and interfaces

| Interface | Contract |
| --- | --- |
| Map URL | `mode`, `region`, `request`, `snapshot`, `freq`, `ra`, `dec`, `fov`, `projection`, and `labels` restore the selected on-demand region, exact snapshot, camera, and labels. Legacy frame-pair values are ignored. |
| `/api/sky/regions` | `POST` accepts coordinates, width, inclusive UTC dates, and wavelength; `GET` returns paginated published `regions` and sanitized active `processing` and recent `failed` requests. |
| `/api/sky/region-requests/<request-id>` | `GET` returns state, counts, a sanitized outcome, current generation, and published snapshot summaries. |
| `/api/sky/region-requests/<request-id>/retry` and `/refresh` | Same-origin `POST` retries eligible failed, canceled, or limited work or explicitly rediscovers. Production quota failures include `retry_at` and `Retry-After`. |
| `/api/sky/region-requests/<request-id>/cancel` | Same-origin anonymous `POST` atomically cancels active work and revokes its lease. Terminal requests remain unchanged; repeated requests are idempotent. |
| `/api/sky/region-requests/<request-id>/observations` | `GET` paginates sanitized source evidence using `offset`, with optional `generation` or `snapshot` scope. Snapshot scope returns only revisions used by that snapshot. |
| `/api/sky/map/catalog?request=<uuid>&snapshot=<uuid>` | Returns only snapshot summaries for the required request's committed generation. Optional `snapshot` retains a historical on-demand revision belonging to that request. |
| `/api/sky/snapshots/<snapshot-id>` | Returns metadata and app-owned layer URL for a snapshot in a committed on-demand generation. |
| `/api/sky/tiles/<snapshot-id>/<resource>` | Streams validated, authorized immutable on-demand snapshot assets from private storage. |

The old groups, observations, manifest, individual-frame, weekly-map, and comparison-HiPS endpoints are retired. Existing historical database rows and bucket objects are not deleted, but their former app URLs no longer serve imagery. Object details and markers remain temporary UI state.

## Data pipeline

```text
Viewer request → durable Postgres queue → Cloudflare Container Python worker
    → IRSA SIA2 general + deep discovery → anonymous public S3 FITS sections
    → native spectral/quality masks → bounded TAN reprojection
    → latest-valid daily snapshots → private atlas FITS/HiPS assets
    → lease-fenced committed generation → request-scoped app APIs
```

The worker entry point is `src-worker/worker.py`. Its source, byte, time, and attempt limits, plus retry/cancel behavior, are specified in [On-Demand SPHEREx Regions](#on-demand-spherex-regions) and the [pipeline guide](../src-worker/README.md#on-demand-worker).

Each private `GET /health` response reports whether that worker is busy, whether queued or expired-lease work is claimable, and the next unexpired lease expiry when present. Supervisors check active work every 30 seconds without a fixed queue-lifetime cutoff, and stop after three consecutive startup or health failures. Failed wake RPCs try unused slots without exceeding the five-slot pool. See [ADR 0049](adr/0049-active-worker-supervision.md). An idle supervisor can schedule a token-guarded check at the earliest lease expiry within a 150-second recovery window, then stops its container immediately; the SDK's two-minute inactivity timeout remains a fallback. Consume internal health and wake response bodies so idle container accounting can release them. The pool uses fixed slot identities and the existing queue; it requires no new database migration.

Assess each source only against the request's frozen inventory. Validate cloud location, ETag, FITS units, celestial and spectral WCS, quality flags, variance, and observation date. Preserve native wavelength selection per pixel; reject unusable samples instead of filling holes. Reprojection propagates variance, and a field with no usable pixels finishes as empty rather than complete imagery. Source and snapshot metadata retain observation times and scientific warnings; zodiacal-light backgrounds are not subtracted.

Read remote FITS sections through an ETag-keyed source block cache with 1 MiB blocks, at most four per source, and at most four sources retained. The 16 MiB per-container bound applies to cached blocks rather than total worker memory or the per-request input budget. See [ADR 0034](adr/0034-bounded-atlas-cells.md) and the [source cache guide](../src-worker/README.md#source-cache).

Python and the request API share `src-worker/processing-version.json`; increment its version when calibration, quality, reprojection, or snapshot algorithms change. Requests use a version/inventory-specific namespace, preventing incompatible cache reuse while preserving existing on-demand generation IDs.

### Observation catalog and source contracts

The former fixed individual-observation catalog and its reader endpoints have been retired under [ADR 0044](adr/0044-retire-preprocessing-paths.md). Historical `atlas_observations` rows and their storage objects remain in place. Current request source evidence and assessment rows are scoped to the committed on-demand generation; public responses contain sanitized observation information, not private object keys or raw FITS headers.

### Moving-object regions

The fixed moving-object processor, JPL prediction generation, observation-pair viewer, and associated routes are retired under [ADR 0044](adr/0044-retire-preprocessing-paths.md). Earlier decisions [0022](adr/0022-moving-object-regions.md), [0024](adr/0024-anchor-relative-registration.md), and [0025](adr/0025-moving-frame-retries.md) remain historical. Existing rows and objects have not been deleted; predictions and motion detection are not part of the current on-demand viewer.

### Weekly atlas and HiPS contracts

The former fixed weekly mosaic and comparison workflow and its weekly-map/HiPS comparison endpoints are retired under [ADR 0044](adr/0044-retire-preprocessing-paths.md). Historical weekly rows and assets remain stored, not served through those removed routes. [ADR 0008](adr/0008-weekly-sky-map.md) preserves the earlier decision.

The current on-demand worker retains the HiPS tile projection and sparse transparent coverage needed to render immutable request-scoped daily snapshots. It does not recreate a weekly comparison product.

### Atlas table names

The [October 17 rename migration](../migrations/20261017083935_renamed_atlas_tables/migration.sql) and historical table declarations remain preserved. [ADR 0044](adr/0044-retire-preprocessing-paths.md) does not delete legacy `atlas_observations`, `atlas_mosaics`, `atlas_comparisons`, `atlas_bookmarks`, or `atlas_frame_retries` data. Current on-demand behavior uses the region/request/generation records, `atlas_sources`, and `atlas_snapshots`.

### Atlas storage buckets

Use private `atlas` for on-demand source cutouts, aligned FITS, snapshots, and HiPS tiles, with version directories at the bucket root. The app validates a published snapshot and its asset membership before reading a private object. Never fall back to a different bucket or return private storage keys or credentials. Existing legacy objects in `atlas` and `main` are not removed by this source-code cleanup, but no retired observation or comparison endpoint serves them.

[ADR 0013](adr/0013-dedicated-atlas-bucket.md), [ADR 0016](adr/0016-strict-storage-buckets.md), and [ADR 0017](adr/0017-root-atlas-keys.md) record the prior storage decisions. The [pipeline guide](../src-worker/README.md#atlas-products) defines current object paths.

### Publication sessions and failure handling

Implement [ADR 0010](adr/0010-session-bound-pipeline-publication.md) in `src-worker/database.py`. For Python ingestion only, convert a Neon `-pooler` hostname to the corresponding direct hostname while preserving credentials and connection parameters. Leave direct Neon and other hosts unchanged. Use one autocommit session with dictionary rows.

Run `SELECT 1` every 30 seconds only when the session is idle. Leave active transactions and rollback to the processing thread. Stop the heartbeat when processing exits. On connection loss, close the session and propagate the failure without reconnecting. Skip advisory unlock queries on a closed connection so cleanup preserves the original error. A new run resumes from committed assessments.

Verify hostname conversion and preserved parameters, idle heartbeat cleanup, active-transaction handling, and original-error propagation in [database tests](../tests/test_database.py). Local integration checks exercise idle-session expiry, lock exclusivity, and terminated sessions. The October 11 production workflow verified source assessment without a session failure. That successful batch does not establish weekly publication; inspect the backlog and ready-comparison counts separately.

### Deployment and generation workflows

[ADR 0060](adr/0060-allowlist-deployment-secrets.md) retains the five-setting allowlist: `DATABASE_URL`, `AWS_ENDPOINT_URL_S3`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, and `AWS_REGION`. Local provisioning keys and metadata never become application bindings. Production `just deploy` validates the selected environment file, builds with production mode, migrates, and uploads prebuilt output using a private temporary secrets file that is removed on exit. A failed migration prevents upload; upload failure does not undo migration. Compose startup and teardown skip Docker when `CI=true`.

[ADR 0061](adr/0061-native-worker-previews.md) replaces separately named Cloudflare Workers with native Previews under Worker `tekong`. Branch pushes and branch-only manual dispatch select Production for `main` and Preview otherwise. A branch creates or reuses Neon `preview/<id>` through `neondatabase/create-branch-action@v6`. The ID remains the lowercase Git branch with non-ASCII-alphanumeric runs replaced by `-`, truncated to 24 characters and trimmed, followed by ten hexadecimal SHA-256 characters of the original full branch; an empty slug becomes `branch`. The native Preview name is `tekong-preview-<id>`. Workflow-and-branch concurrency retains active-run cancellation.

Preview setup requires `NEON_API_KEY` and Actions variables `NEON_PROJECT_ID`, `NEON_PARENT_BRANCH_ID`, `NEON_DATABASE_NAME`, and `NEON_ROLE_NAME`. The Neon action returns the selected database's direct URL; the pinned Neon CLI pulls only object-storage settings for that branch ID. Reject a storage endpoint outside that branch and write only the five app settings to `.env.preview`, masking values and removing temporary credential files after the run. `just environment=preview deploy` requires a valid `CF_PREVIEW_ID`, migrates the isolated database, then runs `cf previews deploy tekong-preview-<id>`, which builds with `isPreview=true` and Vite's default production mode. The pinned TanStack Start adapter rejects explicit `--mode` on builds and Preview commands; only prebuilt production upload passes `--mode production`. Do not prebuild a Preview with `cf build`, and reject ordinary deployment intent combined with preview mode.

Keep configuration names `tekong` and `tekong-worker`; Cloudflare generates each Preview's actual Container app and DO namespace. The `WORKER` upload binding names local class `Worker` without `script_name`, preventing calls into production. Because `cf` beta.26 lacks a Preview secrets-file flag, Preview configuration uses `unsafe:secret_text` metadata populated from the five selected environment values. Configuration rejects missing values. The upload serializes these as encrypted `secret_text` bindings, not plain variables. Provisioning keys remain excluded. Run deployment with `umask 077`: Preview Build Output contains secret upload values and must remain ignored, private, and absent from artifacts. Production retains normal `bindings.secret()` declarations. Preview builds omit development CA bindings and retain production quotas.

The parent Worker declares `tekong.dennise.me` with production enabled and Previews disabled, plus `dennise.dev` with production disabled and Previews enabled. Branch builds attach neither domain directly. Apply parent trigger configuration once before custom Preview URLs activate; then Cloudflare supplies `https://tekong-preview-<id>.dennise.dev`. Actions exposes the intended URL in its summary and deployment environment. See [setup](development.md#branch-previews) for the trigger-only command and domain provisioning requirements.

Acceptance checks in [deployment safeguards](../tests/test_workflow.py) cover branch-only routing, stable bounded Preview identities, shared parent Worker identity, local DO binding semantics, parent-domain traffic flags, five encrypted Preview secret bindings, excluded provisioning keys and local CA, storage-branch isolation, rejected non-Preview intent and missing secrets, and migration failure blocking both upload paths. Hosted rollout remains pending as of November 13, 2026. Deleting a Cloudflare Preview removes its associated Cloudflare resources, but does not remove the Neon branch. Git branch deletion and PR closure do not trigger cleanup; Cloudflare can evict old Previews at provider limits.

The GitHub Actions image-generation workflow is removed locally and was disabled remotely on November 9, 2026. The fixed-field CLI was subsequently retired under [ADR 0044](adr/0044-retire-preprocessing-paths.md). Operators may drain already queued on-demand requests with `just worker` or process one with `just worker-once`. The Cloudflare Container is the request-driven production worker; it has not been deployed by this task.

### Automatic ingestion catch-up

The previous fixed-field GitHub Actions continuation described in [ADR 0011](adr/0011-automatic-pipeline-catch-up.md) is retired by [ADR 0037](adr/0037-remove-actions-image-pipeline.md) and [ADR 0044](adr/0044-retire-preprocessing-paths.md). The current worker reclaims eligible leases and resumes a request with its frozen inventory and remaining budgets. Canceled, failed, or limited requests require an eligible retry; no legacy automatic workflow is launched.

## System and operations

| Part | Responsibility |
| --- | --- |
| TanStack Start, React, TypeScript, Effect, Cloudflare Workers | Atlas viewer, public region directory and request APIs, scoped catalog, and private asset streaming. |
| Python scientific stack and Cloudflare Container | Bounded on-demand SIA discovery, FITS calibration, WCS reprojection, latest-valid snapshots, and HiPS publication. |
| Postgres | Durable region requests, leases, frozen inventories, completed generations, source assessments, and snapshots; historical tables remain. |
| Private Neon `atlas` bucket; S3Mock locally | Private on-demand FITS and HiPS assets. Historical objects in `atlas` and `main` remain stored without legacy app routes. |

The Cloudflare Deployment workflow remains separate from region processing. It writes the app secrets to the selected environment file, and `just deploy` validates the file and runs migrations before uploading the prebuilt Worker. The on-demand Container uses the same database and storage credentials through its private binding. Production rollout and resource costs remain unverified.

## Team ownership

| Owner | Deliverable |
| --- | --- |
| Jian Wei, data pipeline | Discover and assess sources; preserve calibration, quality masks, and provenance for on-demand products. |
| Aryan, viewer | Region selection, shared job directory, timeline, responsive layout, and shared views. |
| Dennise, platform and integration | Worker deployment, Postgres migrations, private storage, failure recovery, and cost measurement. |

All three review the end-to-end flow. Keep published imagery and its provenance complete before expanding sky coverage or adding detection.

## Acceptance and remaining validation

- A visitor can request a bounded region, see truthful processing/empty/failure/limit states, inspect observation evidence, and reopen a committed cached generation.
- Two same-day regions remain independent; exact on-demand snapshots and camera state survive shared URLs and refreshes.
- Cancellation, retry, lease expiry, and publication failure preserve the last good generation and cannot expose stale or partially published assets.
- Public production quotas, trusted development quota exemption, same-origin mutations, per-job budgets, and private storage boundaries retain their contracts.
- Production rollout, physical-device gestures, live provider availability, broader scientific coverage, and operating costs require separate verification.

## Historical implementation notes

The original fixed-pair prototype, retained observation catalog, weekly comparison products, and fixed-cell generation are historical. [ADR 0044](adr/0044-retire-preprocessing-paths.md) removes their active frontend/API and command-line paths while preserving migrations, rows, and objects.

### Historical source and publication behavior

[ADR 0002](adr/0002-fits-fetched-on-demand-from-irsa.md) originally fetched FITS over IRSA HTTP without retaining raw sources. [ADR 0003](adr/0003-python-pipeline-separate-from-web-app.md) separated Python processing from the web application. [ADR 0004](adr/0004-r2-for-pipeline-outputs.md) used a mutable preview manifest. The current worker uses anonymous NASA S3 sections, a durable request catalog, and immutable private assets.

### Historical calibration and alignment

[ADR 0005](adr/0005-wcs-wave-interpolation-for-wavelength.md) recorded the original WCS-WAVE lookup, and [ADR 0006](adr/0006-wcs-reprojection-for-alignment.md) the original reprojection approach. Current on-demand processing retains native per-pixel spectral evaluation, quality masks, and bounded TAN reprojection. Historical seed-pair residuals do not establish scientific equivalence or motion detection. Dated earlier processing observations are retained in the [pipeline history](../src-worker/README.md#automation-and-rollout).
