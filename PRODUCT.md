# Product Specifications

Skywander is a public Sky Viewer for exploring the night sky and observing how it changes, without an account. Exploring known celestial objects comes first, and NASA SPHEREx observations add a closer look at a chosen patch of sky. It began as Space Tekong, [Team Tekong](https://www.spaceappschallenge.org/2026/find-a-team/tekong/)'s entry for the NASA International Space Apps Challenge 2026 challenge [Planet X and SPHEREx](docs/references/challenge.md).

## Purpose

Skywander lets anyone wander the sky: look around, find an object by name, learn what it is, and share the view.

SPHEREx maps the whole sky every six months in 102 near-infrared bands. Moving objects such as asteroids, comets, nearby stars, and brown dwarfs reveal themselves by shifting position between observations, but the data volume is too large for any one person to inspect. The original challenge asked for a public-facing web tool that displays SPHEREx images of a chosen patch of sky and makes it easy to see how they change over time.

Skywander's interpretation of the essential workflow is: SPHEREx images from different times, then easy visual comparison, then helping people notice what changed. The required outcome is an accessible comparison tool. Discovering Planet X, training a model, or fully automatic detection are enhancements, not the minimum solution.

## Users

- First-time visitors without astronomy experience who want to explore the sky and understand what SPHEREx imagery shows.
- Space Apps judges and participants, who know it as Space Tekong, testing the named targets: Barnard's Star, Epsilon Indi B, WISE 0855, RW Aurigae, and R Draconis.
- Enthusiasts and researchers who want to request real SPHEREx data for a field, compare dates, measure brightness, and inspect motion candidates with their evidence.

## Terminology

- **Sky Viewer**: The general map, with its reference imagery, search, labels, and known objects.
- **Atlas**: The SPHEREx imagery shown in the Sky Viewer, with its data and processing.
- **Region Request**: A square field with dates, a wavelength range, and processing rules. Equal requests share one result.
- **Observation**: One SPHEREx exposure. A reprocessed exposure is not a new observation.
- **Snapshot**: A cumulative image in which each pixel shows its newest valid observation up to a day.
- **Generation**: One published result of a request, with all its snapshots. Older ones stay reachable after a refresh.
- **Candidate**: A possible moving source that needs investigation, never a confirmed discovery.
- **Known Object**: Reference information from a catalog, not a SPHEREx detection.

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
- An exact published match opens at once, without processing or quota use. Other requests run as shared background jobs, with visible progress, cancellation, retry, and refresh.
- **Regions → All Regions** lists active, cached, and failed or canceled shared work. Layers → Cached Regions highlights requested footprints.
- A vertical timeline steps through cumulative daily snapshots. Valid-pixel borders show the actual composite coverage.
- **Analysis → Compare Images** compares dates by color, blink, or fade, including compatible snapshots from other requests, and opens individual exposures with playback, mean, and difference views.
- **Analysis → Brightness** measures the selected region center across DR1 and QR3 exposures and plots a spectrum and time series.
- **Analysis → Motion Candidates** runs an explicit candidate search over the region's frozen inventory and shows ranked candidates, rule outcomes, known-object checks, and exposure cutouts with blink.
- **Analysis → Spectral Imaging** queues official DR1 cube cutouts, false-color RGB composites, and calibrated differences between two independent exposures.
- Layers adds Gaia DR3 and AllWISE catalog overlays with quality flags.

### Sharing And Guidance

- URLs restore the mode, region request, snapshot, candidate, camera, projection, labels, comparison choices, and overlays, so views can be shared.
- Optional guided walkthroughs teach Free Exploration and SPHEREx Analysis by following visitors through the real controls.
- In SPHEREx Analysis, Menu shows the public processing quotas and their reset times.

## Scientific Boundaries

- Cumulative snapshots mix exposure times and are not independent epochs or single exposures.
- Visual changes, display arithmetic, and candidates do not establish motion, variability, or discoveries. Candidate scores rank review priority and are not probabilities.
- Archive metadata matches are potential coverage, not guaranteed usable pixels. Missing and quality-masked pixels stay transparent.
- Catalog overlay positions are not propagated to observation dates, and known-object labels are not SPHEREx detections.
- The DR1 cube is a time-mixed release product, not 102 simultaneous observations.

## Success Criteria

- Visitors can move between dated snapshots of one real field at a comparable wavelength, on a common grid, with invalid areas transparent.
- A visitor understands the timeline and its limits in about two minutes.
- A shared link restores the exact request, snapshot, camera, mode, and labels.
- The last good imagery stays available when a processing job fails.

## Out of Scope

- Accounts, private workspaces, and per-user history.
- Precomputed sky products. All SPHEREx processing starts from a visitor's request.
- Confirmed discoveries, certified photometry, and survey completeness estimates.
- Moving catalog positions to the observation date, stacked epochs, and automatic variability claims.

## Details

The [Feature Specifications](docs/references/specifications.md) hold the rules, limits, and reasons behind each feature.
