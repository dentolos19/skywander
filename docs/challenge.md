# Planet X and SPHEREx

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

The [build specifications](specs.md) define the current scope and implementation. The repository has a starter TanStack Start app, but no SPHEREx viewer or processing pipeline has been implemented yet. **Jian Wei** owns data processing, **Aryan** owns the viewer, and **Dennise** owns Cloudflare integration. The October 31, 2026, prototype should help a student or other first-time visitor:

- Find one real comparison region in a simple sky overview.
- Blink between aligned, dated observations, pause, and step manually through the available frames.
- Inspect one verified comparable wavelength view, with plain-language evidence and links to the original observations.
- Mark a position and share a URL that restores the exact frames and marker.

The pipeline should search bounded sky areas automatically and label any highlighted change as a **candidate for investigation**, not a confirmed object. A valid comparison without visible motion can be shown honestly. October processing can run on demand; scheduling follows after repeat runs are reliable. The current design uses Cloudflare Workers for the web app, a Cloudflare Container for FITS processing, and R2 for versioned images and manifests, within a measured $20 monthly cap.

## Data Approach and Evidence

The proposed data path is: search IRSA SPHEREx Quick Release images through SIA, request small FITS cutouts, check quality and wavelength compatibility at the same sky position, align frames on a common grid, render previews, and publish a manifest. Wavelength varies across a SPHEREx image, so arbitrary exposures are not automatically comparable. Different processing versions of one exposure are not distinct observation dates, and predicted object positions are not detections.

A promising QR2 D1 pair was found near **RA 270°, Dec +66.5607°**, observed on **August 15, 2025**, and **April 15, 2026**. Initial position-specific wavelength estimates are close to 0.910 µm. The [2025 image](https://irsa.ipac.caltech.edu/ibe/data/spherex/qr2/level2/2025W33_2C/l2b-v20-2025-267/1/level2_2025W33_2C_0253_1D1_spx_l2b-v20-2025-267.fits) and [2026 image](https://irsa.ipac.caltech.edu/ibe/data/spherex/qr2/level2/2026W16_1A/l2b-v24-2026-110/1/level2_2026W16_1A_0482_1D1_spx_l2b-v24-2026-110.fits) are candidate inputs; their alignment, quality, and visible motion remain unverified.

## Success Criteria

A successful solution should:

- Display SPHEREx imagery in a public web interface.
- Let users compare dated observations of one real sky region at a comparable wavelength.
- Align stationary sources and expose missing or invalid image areas.
- Help a visitor understand the comparison and open its source observations in about two minutes.
- Preserve exact frames and a marker in shared URLs.
- Distinguish observed changes and candidate flags from confirmed discoveries.
- Keep the last good public catalog available when an automated processing run fails.

## Open Questions

The team still needs to:

- Validate the seed pair's coverage, wavelength, image quality, alignment, and any visible change.
- Calibrate quality and registration thresholds on real examples, including artifacts that mimic change.
- Benchmark Cloudflare cutout processing and set a measured search limit within the monthly cap.

## Sources

- [Official Planet X and SPHEREx Challenge](https://www.spaceappschallenge.org/2026/challenges/planet-x-and-spherex/), published September 17, 2026.
