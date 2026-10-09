# Space Tekong Build Plan and Specifications

## Goal

Build a public SPHEREx sky viewer that lets a student compare real observations of the same region and understand a possible change within two minutes. Deliver a working prototype with one region by October 31, 2026. The design must allow additional regions and observations without changing the viewer.

The [challenge context](challenge.md) defines the broader problem. This document defines the October product and how the team will build it.

## October Prototype

- Open on a guided comparison of one real sky region, with a simple sky overview showing its location.
- Blink between two dated observations, pause, and step manually. Keep the images aligned and use consistent brightness settings.
- Offer one verified wavelength view. Add another only after validating a comparable pair.
- Explain the view in plain language. Let visitors open observation dates, wavelength, coordinates, quality notes, and original IRSA sources.
- Let a visitor mark a position and share a URL that restores the region, exact frame IDs, view, and marker.
- Run the complete image-search and processing job on demand on Cloudflare. It may find no publishable comparison; the existing catalog must remain available.
- Label automatically highlighted changes as **candidates for investigation**, never confirmed objects or discoveries.

A comparison without visible motion still qualifies as the October prototype when it is labeled honestly. A verified moving example is the preferred guided view, not a reason to invent or overstate a detection.

## Data Pipeline

**Architecture Update**: The original proposal in this section and the System Shape section below is superseded by [ADR 0007](adr/0007-automated-sky-catalog.md). The implemented pipeline runs through GitHub Actions, discovers configured QR3 regions through IRSA SIA, reads source pixels directly from anonymous public S3, preserves locally cropped source and aligned FITS products, and publishes its catalog to Postgres `sky`. Sky Viewer selects a database-backed pair; R2 stores private image assets. See [the current pipeline documentation](../pipeline/README.md) for configuration, validation thresholds, API details, and rollout status. Automated candidate ranking remains outside this revamp.

```text
IRSA SIA metadata → bounded sky-area search → matching observations
             → IRSA FITS cutouts → quality and wavelength checks
             → common sky grid and registration check → previews and candidate scores
             → immutable R2 assets and manifest → public catalog
```

1. **Discover**: Query [IRSA SIA](https://irsa.ipac.caltech.edu/ibe/sia.html) by small sky area, collection, time, and wavelength. Cycle through a bounded set of sky areas so each run stays within the processing budget. Record observation IDs and processing-release versions; a reprocessed exposure is not a new observation date. Avoid unconstrained archive queries, which IRSA says can time out.
2. **Pair**: Group observations by overlapping sky coverage and distinct observation times. The SIA `BAND` filter is only a first pass: SPHEREx wavelength changes across a detector, so check the wavelength and bandwidth at the _same sky position_ in both files.
3. **Fetch**: Use [IRSA's cutout service](https://caltech-ipac.github.io/spherex-archive-documentation/spherex-data-products/#cutouts-of-spectral-image-mefs) to request only the area being compared. Preserve the FITS `IMAGE`, `FLAGS`, `VARIANCE`, `ZODI`, `PSF`, and `WCS-WAVE` data. Use the detailed spectral calibration products when a visualization-grade wavelength lookup is insufficient for a scientific claim.
4. **Validate**: Reject missing coverage, incompatible wavelengths, bad pixels, excessive noise, and unsuitable backgrounds. Resample passing images onto one sky grid, then check registration against stationary sources. Set numerical thresholds from inspected examples rather than guessing them in advance. [IRSA documents](https://irsa.ipac.caltech.edu/data/SPHEREx/docs/SPHEREx_Expsupp_QR_v2.0.pdf) artifacts that can mimic change.
5. **Render and rank**: Produce browser-sized previews with the same brightness scale and an explicit missing-data mask. Measure changes to rank regions and possible motion for investigation. Two images can support a visual comparison or candidate flag, not a confirmed discovery.
6. **Publish**: Upload source cutouts, previews, and a versioned JSON manifest to R2. Only after every artifact passes validation, update the public catalog pointer. A failed run leaves the last good catalog intact and alerts a teammate.

The first data fixture is a promising QR2 D1 pair near **RA 270°, Dec +66.5607°**, observed on **August 15, 2025** and **April 15, 2026**. Initial lookups give closely matching wavelengths near 0.910 µm. Alignment, quality, and visible movement remain unverified. Use [the 2025 observation](https://irsa.ipac.caltech.edu/ibe/data/spherex/qr2/level2/2025W33_2C/l2b-v20-2025-267/1/level2_2025W33_2C_0253_1D1_spx_l2b-v20-2025-267.fits) and [the 2026 observation](https://irsa.ipac.caltech.edu/ibe/data/spherex/qr2/level2/2026W16_1A/l2b-v24-2026-110/1/level2_2026W16_1A_0482_1D1_spx_l2b-v24-2026-110.fits) as pipeline inputs, not as a preapproved moving-object example.

## System Shape

| Part                                              | Responsibility                                                                                                  |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Existing TanStack Start app on Cloudflare Workers | Serve the sky overview, comparison viewer, manifest, and shareable URLs.                                        |
| One Python Cloudflare Container                   | Run FITS parsing, wavelength and quality checks, image alignment, rendering, and bounded search.                |
| Cloudflare R2                                     | Store immutable cutouts, previews, and manifests plus one small public catalog.                                 |
| On-demand Worker trigger                          | Start the complete processing run for the October prototype. Add a Cron trigger after repeat runs are reliable. |

Use the existing Bun, React, TypeScript, and Cloudflare setup. Keep the public manifest small: region coordinates and name; frame IDs, times, wavelengths, and release versions; preview and source URLs; comparison status and warnings; and candidate positions with their evidence. Shared URLs reference immutable frame IDs, so later updates cannot silently change a visitor's evidence.

The [Cloudflare Container Cron example](https://developers.cloudflare.com/containers/examples/cron/) shows the later scheduling path. Workers have limited memory for scientific FITS processing, while [Containers](https://developers.cloudflare.com/containers/platform/pricing/) run a full Python environment and meter CPU and memory. Use [R2](https://developers.cloudflare.com/r2/pricing/) for the prepared files. Benchmark representative cutouts, then set a conservative per-run limit and monitor actual charges against the **$20 monthly cap**.

## Build Sequence

| Target     | Deliverable                                              | Exit Check                                                                                                           |
| ---------- | -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| October 4  | Inspect the candidate pair and choose the first region.  | Source files, date, wavelength, coverage, flags, and registration are recorded; unsuitable pairs are rejected.       |
| October 11 | Build the processing command and manifest.               | One command turns source observation IDs into aligned previews, evidence, and a repeatable manifest.                 |
| October 18 | Build the guided viewer.                                 | A visitor can blink, pause, step, inspect evidence, and share the exact view on desktop and phone.                   |
| October 25 | Run the bounded search and processing job in Cloudflare. | An on-demand run can find and assess a region without manual data editing; a failed run preserves the prior catalog. |
| October 31 | Publish and test the prototype.                          | The two-minute user test passes, source links work, and measured processing usage fits the monthly cap.              |

## Team Ownership

| Owner                              | Deliverable                                                                                                                                                   | Exit Check                                                                                      |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Jian Wei — data pipeline           | Find and assess IRSA observations; fetch cutouts; check wavelength, flags, variance, and alignment; produce previews and the manifest.                        | One real pair produces repeatable outputs with recorded quality results.                        |
| Aryan — viewer                     | Build the sky overview, blink and step controls, evidence panel, responsive layout, and shareable marked views.                                               | A new visitor can compare the real frames and open their sources in two minutes.                |
| Dennise — platform and integration | Run processing in a Cloudflare Container; store and publish versioned R2 assets; add the on-demand trigger, failure alerts, deployment, and cost measurement. | A valid run updates the public catalog, while a failed run leaves the previous comparison live. |

Jian Wei provides a sample manifest and previews early so Aryan and Dennise build against the same data contract. Dennise helps verify the first image pair before focusing on Cloudflare integration. All three review the end-to-end flow at each milestone. If a milestone slips, keep the one-region comparison and provenance complete before adding more regions or candidate ranking.

## Acceptance Checks

- A person outside the team can find the guided example, compare dates, explain what the view does and does not show, and open the original observations in two minutes.
- Both displayed frames cover the same coordinates at comparable wavelengths. Stationary sources align; masks expose missing or invalid pixels.
- Dates represent observation times rather than processing-release dates. Each frame records its release version and original IRSA URL.
- A shared URL restores the same frames and marker after the public catalog changes.
- A failed or low-quality processing run cannot replace a valid public comparison. The failure is visible to the team.
- A measured run establishes the maximum sky areas, cutouts, and container time per month under the $20 cap.

## Open Validation Work

- Verify whether the seed pair has a visible, defensible change. No such motion has been established yet.
- Benchmark FITS cutout size, alignment time, and Cloudflare Container usage before choosing scan breadth or schedule.
- Calibrate quality and registration thresholds on real SPHEREx examples. Recheck them when IRSA publishes reprocessed releases.
