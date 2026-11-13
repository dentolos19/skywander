# Planet X and SPHEREx

## Requested On-Demand Direction — November 9, 2026

The user wants visitors to select bounded sky regions, request SPHEREx observations and metadata, and reuse processed products from the private `main` bucket without an account. In SPHEREx Analysis, Analysis opens the request form, Regions lists shared active, failed/canceled, and cached work, and Layers highlights published footprints. Any visitor can cancel active shared work; existing published on-demand imagery remains available. The Worker runs in Cloudflare Containers. Fixed-field generation, moving-object/weekly comparison paths, and their old APIs have been retired; shared scientific processing remains. The release was deployed November 10, 2026 at 15:59:04 UTC, and inventoried obsolete production tables, rows, and bucket objects were removed during cutover. See [ADR 0052](adr/0052-private-main-bucket.md), [ADR 0053](adr/0053-retire-legacy-catalog.md), and the [deployment record](deployment.md).

## Atlas expansion update — November 3, 2026

The local implementation expands SPHEREx imagery through adjacent bounded northern cells, independently versioned per wavelength. Immutable daily manifests display their layers together; source observation times and invalid pixels remain explicit. Resumable discovery and independent moving/atlas workloads reduce restart coupling. Broader usable coverage still depends on actual accepted SPHEREx measurements. Cell overlaps use deterministic layer precedence, not an instantaneous or globally timestamp-arbitrated exposure. Production publication and operating costs remain separate rollout work. See the [processing specification](specs.md#resumable-atlas-processing).

## Official Challenge

Tekong is pursuing the NASA Space Apps challenge [Planet X and SPHEREx](https://www.spaceappschallenge.org/2026/challenges/planet-x-and-spherex/).

The challenge is categorized as **Advanced** and identifies **Astrophysics**, **Planets & Moons**, and **Software** as its principal skill areas.

## Problem Statement

Since 2025, NASA's SPHEREx mission has mapped the entire sky every six months in 102 bands of near-infrared light. Its observations contain more than one billion objects. Comets, asteroids, stars, brown dwarfs, and potentially undiscovered planets can reveal themselves by changing position between observations, but the volume of data makes manual inspection by any one person impractical.

The challenge is to create a **public-facing web tool** that displays SPHEREx sky images and makes it easy for anyone to quickly see how the sky changes over time.

## Tekong's Interpretation

The essential workflow is:

> SPHEREx images from different times → easy visual comparison → help people notice what changed.

The required outcome is an accessible comparison tool. The challenge does not require the team to discover Planet X, train an AI model, or build a fully automatic detection pipeline. Those capabilities may strengthen the project, but they are enhancements rather than the minimum solution.

## Conversation Context

The earlier [NASA Challenge conversation](chatgpt-conversation://6aa17a15-ba78-83ec-b93b-4cd52bbd4577) explored names beginning with “Pulau,” chose **Tekong** as a reference to Singapore's Pulau Tekong, and used **Space Tekong** for the app. It then returned to the challenge statement, requested a dark, star-filled, 16:9 Space Tekong banner, and developed an initial app proposal. The accessible export contains five turns and is a summary source, not a verbatim record. The banner result and a linked `Space_Tekong_Build_Plan.md` attachment were unavailable in that export; the repository's `banner.png` cannot be identified as that result from the export alone.

The initial proposal was a guided time explorer for people without astronomy experience: two or three curated regions, two dated observations per region, one usable wavelength, blink or side-by-side comparison, a timeline, source evidence, and marked, shareable views. Known-object overlays and automatic detection were proposed as later additions. Its suggested React, Vite, Tailwind, Aladin Lite, FastAPI, Python astronomy libraries, local files, SQLite, Docker Compose, and Coolify stack and four-person, 48-hour schedule were historical ideas, not current commitments. The conversation also raised event preparation rules without resolving them; that topic was later set outside this product plan.

## Current Product Direction

The general exploration interface is **Sky Viewer**; **Atlas** refers to the SPHEREx imagery and processing shown within it.

The [specifications](specs.md) define the current scope and implementation. The repository now has a persistent Sky Viewer, SPHEREx snapshot pipeline, database-backed catalog, and custom celestial-object controls. Jian Wei owns data processing, Aryan owns the viewer, and Dennise owns platform integration. The October 31, 2026 prototype should help a first-time visitor:

- Explore the reference sky and identify known stars, deep-sky objects, and constellations.
- Switch to SPHEREx Analysis, request a region and wavelength, and follow active jobs or open cached imagery from Regions.
- Move the date slider through cumulative images that retain the latest valid pixel available by each cutoff.
- Use the region timeline to inspect cumulative images by date; preserve source times, wavelengths, quality warnings, and provenance in scoped metadata APIs.
- Share the exact on-demand request and snapshot, camera, mode, and label visibility.
- Keep historical shared timelines within their committed generation, and process new work only with its recorded scientific version.
- Inspect known-object reference information without treating catalog labels as SPHEREx detections.

An earlier moving-object design used a region around main-belt asteroid 29 Amphitrite's August 5–11, 2026 QR3 visit. That processor and its comparison paths have been retired. [ADR 0022](adr/0022-moving-object-regions.md) preserves the historical design; [ADR 0044](adr/0044-retire-preprocessing-paths.md) records the retirement.

The web app runs on Cloudflare Workers. GitHub Actions remains available for deployment; the image-generation workflow was removed under [ADR 0037](adr/0037-remove-actions-image-pipeline.md). A pool capped at five Cloudflare Containers processes independent region requests concurrently, with excess work waiting in Postgres. See [ADR 0046](adr/0046-bounded-worker-pool.md). Private Neon bucket `main` stores immutable on-demand FITS and HiPS assets; inventoried obsolete production preprocessing products were removed. Earlier local weekly-comparison results are historical evidence. Five-way concurrency and the $20 monthly cost cap require separate verification.

Catalog tables share the `atlas_` prefix. Region, request, generation, source, and snapshot tables support the current flow. Production migration removed seven unused observation, mosaic, comparison, bookmark, retry, and discovery tables while retaining historical migration records. The earlier catalog rename preserved identities; [ADR 0044](adr/0044-retire-preprocessing-paths.md) retired the legacy product APIs, and [ADR 0053](adr/0053-retire-legacy-catalog.md) records the table cleanup.

The October 17 user-requested reset and subsequent repopulation and storage moves are historical rollout records. They do not establish the current production catalog state. The first production on-demand request reached Ready on November 11, 2026 at 00:06:48 Singapore time after processing 16 observations and publishing one snapshot with 24.56% valid-pixel coverage. Browser display remains unverified; see the [deployment record](deployment.md).

Automated candidates are an analysis aid, described below. Known-object identification is catalog reference information, and neither comparisons nor candidates confirm discoveries. Object markers are temporary and are not restored by shared URLs.

## Data Approach and Evidence

The implemented data path uses IRSA SIA discovery, anonymous public S3 FITS sections, retained cutouts and calibration evidence, native pixel wavelength/quality masks, latest-valid daily snapshots, and private HiPS layers. Catalog publication follows completed uploads. Wavelength varies across a SPHEREx image, so arbitrary exposures are not automatically comparable. Different processing versions of one exposure are not distinct observation dates, and predicted object positions are not detections. Earlier weekly mosaics and registered shared patches are historical; see [ADR 0044](adr/0044-retire-preprocessing-paths.md) and [the worker guide](../src-worker/README.md).

The original QR2 D1 seed pair near RA 270°, Dec +66.5607°, observed August 15, 2025 and April 15, 2026, remains historical input rather than the current atlas fixture. The [2025 source](https://irsa.ipac.caltech.edu/ibe/data/spherex/qr2/level2/2025W33_2C/l2b-v20-2025-267/1/level2_2025W33_2C_0253_1D1_spx_l2b-v20-2025-267.fits) and [2026 source](https://irsa.ipac.caltech.edu/ibe/data/spherex/qr2/level2/2026W16_1A/l2b-v24-2026-110/1/level2_2026W16_1A_0482_1D1_spx_l2b-v24-2026-110.fits) remain linked for provenance. Their visible motion was not established. The October 9 local bootstrap instead produced July 20/July 27, 2026 weekly comparisons from QR3 data, with 27.3% shared coverage at 0.910 µm and 25.9% at 0.931 µm. Neither result establishes motion.

## Success Criteria

A successful solution should:

- Display SPHEREx imagery in a public web interface.
- Let users move between dated cumulative snapshots of one real sky region at a comparable wavelength.
- Reproject onto a common sky grid and leave missing or invalid image areas transparent.
- Help a visitor understand the timeline and the limits of cumulative imagery in about two minutes; preserve source-observation evidence in the scoped API.
- Preserve exact on-demand request and snapshot revisions, camera, mode, and label visibility in shared URLs.
- Explain that visual changes do not establish motion or confirm discoveries.
- Keep the last good public catalog available when an on-demand processing job fails.

## Automated Candidates and Sensitivity

Each requested region is searched for automated candidates (see [ADR 0054](adr/0054-request-scoped-candidate-detection.md)). They are possible moving sources for investigation, never discoveries. Inspect Exposure Cutouts connects candidates to dated, sky-aligned observations with manual blink playback, wavelength labels, and transparent missing pixels ([ADR 0058](adr/0058-candidate-exposure-cutouts.md)). The detector needs three or more exposures at SNR 5 or more within one request of at most 31 days, so it can only find objects bright enough and moving enough to be seen that way; a distant, slow planet is outside that reach. No injection completeness curve has been measured on real frames, and neither the synthetic tests nor the [real-region runs](development.md#candidate-detection-on-real-regions-november-12-2026) support a claim about undiscovered planets.

## Open Questions

The team still needs to:

- Verify production browser imagery and timeline display, five-way concurrency, and recovery after rollout.
- Complete the two-minute user test and physical-device gesture checks.
- Assess calibration and quality behavior on further real examples without presenting candidate changes as confirmed discoveries.
- Measure processing, database, and storage costs within the monthly cap.

The earlier moving-example goal used October 20 local observations near predicted positions for 29 Amphitrite. Its processor and comparison routes are retired; that historical result is not a current publication commitment.

## Sources

- [Official Planet X and SPHEREx Challenge](https://www.spaceappschallenge.org/2026/challenges/planet-x-and-spherex/), published September 17, 2026.

Within a selected on-demand region, the map displays the latest valid SPHEREx image at each position, with a date slider for historical cumulative views. These maps mix exposure times and do not establish motion. Former pair APIs are retired. See [ADR 0020](adr/0020-latest-valid-atlas-snapshots.md) and [ADR 0044](adr/0044-retire-preprocessing-paths.md).
