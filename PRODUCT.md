# Product Specifications

Skywander is a public Sky Viewer for exploring the night sky and observing how it changes, without an account. Exploring known celestial objects comes first, and NASA SPHEREx observations add a closer look at a chosen patch of sky. It began as Space Tekong, [Team Tekong](https://www.spaceappschallenge.org/2026/find-a-team/tekong/)'s entry for the NASA International Space Apps Challenge 2026 challenge [Planet X and SPHEREx](docs/references/challenge.md). See [decision 0120](docs/decisions/0120-skywander-rebrand.md).

## Purpose

Skywander lets anyone wander the sky: look around, find an object by name, learn what it is, and share the view.

SPHEREx maps the whole sky every six months in 102 near-infrared bands. Moving objects such as asteroids, comets, nearby stars, and brown dwarfs reveal themselves by shifting position between observations, but the data volume is too large for any one person to inspect. The original challenge asked for a public-facing web tool that displays SPHEREx images of a chosen patch of sky and makes it easy to see how they change over time.

Skywander's interpretation of the essential workflow is: SPHEREx images from different times, then easy visual comparison, then helping people notice what changed. The required outcome is an accessible comparison tool. Discovering Planet X, training a model, or fully automatic detection are enhancements, not the minimum solution.

## Users

- First-time visitors without astronomy experience who want to explore the sky and understand what SPHEREx imagery shows.
- Space Apps judges and participants, who know it as Space Tekong, testing the named targets: Barnard's Star, Epsilon Indi B, WISE 0855, RW Aurigae, and R Draconis.
- Enthusiasts and researchers who want to request real SPHEREx data for a field, compare dates, measure brightness, and inspect motion candidates with their evidence.

## Terminology

- **Sky Viewer**: The general celestial map, reference imagery, camera, search, labels, and known-object exploration.
- **Atlas**: SPHEREx imagery and its region-scoped snapshots, metadata, and processing displayed within the Sky Viewer.
- **Requested Region**: A bounded celestial footprint with a stable geometry identity.
- **Region Request**: Geometry plus absolute dates, collection, wavelength, pixel scale, and processing rules.
- **Observation**: One SPHEREx exposure with its exact observation time, source ID, detector, and processing revision. A reprocessed exposure is not a new observation time.
- **Snapshot**: An immutable cumulative image using each pixel's newest valid source through a daily cutoff. Earlier valid pixels remain underneath later holes.
- **Date Comparison**: Showing the selected snapshot and another date from its generation or a compatible published request. It changes only how pixels are drawn, never the stored imagery.
- **Cached Generation**: A completed inventory and its committed snapshots. Older committed generations remain addressable after refresh.
- **Catalog**: Public request and snapshot metadata derived from D1. App-owned URLs proxy authorized assets from private storage.
- **Cutout**: A bounded FITS section read anonymously from NASA S3 and cropped locally, preserving native calibration and WCS.
- **Known Celestial Object**: Reference information from bundled labels or CDS/SIMBAD lookups, not a SPHEREx detection.
- **Candidate**: A possible moving source requiring investigation. Candidates and visual changes are never confirmed discoveries.

## Core Features

### Free Exploration

- A persistent Aladin Lite map of the DSS2 Color reference sky opens on Orion, filling the screen. Whole Sky shows all of it at once in an Aitoff projection, with a Spherical projection in Menu.
- Search resolves bundled objects, all 88 constellations, and other names through CDS Sesame and NASA MAST, whichever finds it first.
- Identify Object finds the nearest bundled object or queries SIMBAD, and object details show catalog facts, Wikipedia summaries, photos, and what is nearby in the sky.
- Nine label layers cover stars, galaxies, nebulae, star clusters, supernova remnants, asterisms, star clouds, double stars, and constellations. The best-known names show first, and more appear as visitors zoom in or where the view would otherwise be bare.
- Library browses the bundled catalog by category with cached DSS2 thumbnails.
- Right-click actions identify, center, or copy a sky position.

### SPHEREx Analysis

- **Regions → New Region** requests a square field from 0.05° to 1° wide by map click, current view, coordinates, object name, or one of the five challenge targets. Visitors choose up to 31 UTC days from archive-matched dates and a wavelength preset, detector range, or custom range within 0.750–5.000 µm.
- An exact published match opens as a cached region without processing or quota use. Other requests run as shared background jobs in Cloudflare Containers, with visible progress, cancellation, retry, and refresh.
- **Regions → All Regions** lists active, cached, and failed or canceled shared work. Layers → Cached Regions highlights requested footprints.
- A vertical timeline steps through cumulative daily snapshots. Valid-pixel borders show the actual composite coverage.
- **Analysis → Compare Images** compares dates by color, blink, or fade, including compatible snapshots from other requests, and opens individual exposures with playback, mean, and difference views.
- **Analysis → Brightness** measures the selected region center across DR1 and QR3 exposures and plots a spectrum and time series.
- **Analysis → Motion Candidates** runs an explicit candidate search over the region's frozen inventory and shows ranked candidates, rule outcomes, known-object checks, and exposure cutouts with blink.
- **Analysis → Spectral Imaging** queues official DR1 cube cutouts, false-color RGB composites, and calibrated differences between two independent exposures.
- Layers adds Gaia DR3 and AllWISE catalog overlays with quality flags.

### Sharing And Guidance

- URLs restore the mode, region request, snapshot, candidate, camera, projection, labels, comparison choices, and overlays, so views can be shared or embedded.
- Optional guided walkthroughs teach Free Exploration and SPHEREx Analysis by following visitors through the real controls.
- In SPHEREx Analysis, Menu shows the public processing quotas and their reset times.

## Scientific Boundaries

- Cumulative snapshots mix exposure times and are not independent epochs or single exposures.
- Visual changes, display arithmetic, and candidates do not establish motion, variability, or discoveries. Candidate scores rank review priority and are not probabilities.
- Archive metadata matches are potential coverage, not guaranteed usable pixels. Missing and quality-masked pixels stay transparent.
- Catalog overlay positions are not propagated to observation dates, and known-object labels are not SPHEREx detections.
- The DR1 cube is a time-mixed release product, not 102 simultaneous observations.

## Success Criteria

- Display SPHEREx imagery in a public web interface.
- Let users move between dated snapshots of one real sky region at a comparable wavelength, reprojected onto a common grid with invalid areas transparent.
- Help a visitor understand the timeline and its limits in about two minutes, while keeping source-observation evidence available.
- Preserve exact requests, snapshots, camera, mode, and labels in shared URLs.
- Keep the last good published imagery available when a processing job fails.

## Scope

In scope: on-demand processing of bounded SPHEREx regions, shared anonymous job queues with public quotas, cached reuse, the analysis tools above, and production deployment on Cloudflare with D1 and a private R2 bucket.

Out of scope:

- Accounts, private workspaces, and per-user history.
- Precomputed fixed-field or weekly sky products and GitHub Actions image generation, retired under [ADR 0037](docs/decisions/0037-remove-actions-image-pipeline.md) and [ADR 0044](docs/decisions/0044-retire-preprocessing-paths.md).
- Confirmed discovery claims, calibrated photometry certification, and survey completeness estimates.
- Deployment previews and nonproduction hosted environments, retired under [ADR 0094](docs/decisions/0094-production-only-deployments.md).

## Details

- [Feature specifications](docs/references/specifications.md) define behavior, interfaces, data flow, and acceptance checks.
- [Engineering standards](docs/references/standards.md) define contracts and coding rules.
- [Worker operations](src/backend/README.md) cover processing, storage, indexing, and recovery.
- [Decisions](docs/decisions/) record why each approach was chosen.
