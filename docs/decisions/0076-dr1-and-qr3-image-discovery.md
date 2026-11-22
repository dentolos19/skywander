# 0076. Discover DR1 And QR3 Spectral Images Together

- Status: Accepted
- Date: 2026-11-14
- Partially Superseded: [0090](0090-fixed-wavelength-ranges.md) expands wavelength selection while preserving the release union and scientific quality rules.
- Supersedes: The QR3-only collection scope under [0035](0035-on-demand-spherex-regions.md). Processing and publication contracts remain.
- Partially Superseded: [0082](0082-s3-observation-index.md) replaces the live IRSA discovery/availability provider with a Neon index of public S3 metadata. The original rationale and remaining contracts are preserved below.

## Context

Random regions frequently have no QR3 observations within the default single-day selection. IRSA released DR1 in November 2026, reprocessing Surveys 1 and 2 with calibrations compatible with QR3. IRSA recommends searching DR1 and QR3 together, including their deep collections. DR1 all-sky cubes are a different product and cannot provide an exposure timeline.

## Decision

Search the four spectral-image collections `spherex_dr1`, `spherex_dr1_deep`, `spherex_qr3`, and `spherex_qr3_deep`. Keep the existing two narrow wavelength presets, calibration, quality rules, transfer budgets, and immutable publication. Share collections and wavelength ranges through `src-worker/processing-version.json`. New requests use processing version 8 and the `spherex_dr1_qr3` release-family marker. Deduplicate identical cloud objects and revisions across the union while retaining collection provenance. Allow only matching DR1 or QR3 Level 2 paths in the existing anonymous NASA S3 bucket.

### Alternatives Considered

- QR3 alone excludes available earlier survey images.
- Combining QR2 with QR3 mixes calibrations that IRSA warns against.
- Using the DR1 all-sky cube would replace dated exposures with a composite and change the timeline product.

## Consequences

The larger archive increases the chance of finding observations without guaranteeing narrow-band usable pixels. Request identity changes prevent reuse of QR3-only empty results. Historical requests and committed assets remain readable; no database migration or cache deletion is required. Drain version-7 workers before admitting version-8 requests; mixed-version queue routing remains unsupported. A deployment is separate from this implementation.

### Status Notes

Verified locally on November 14, 2026 with live archive data and browser interaction; not deployed. See the [loading record](../guides/development.md).

### References

- [IRSA Data Releases](https://caltech-ipac.github.io/spherex-archive-documentation/spherex-data-releases/).
- [IRSA Data Access](https://caltech-ipac.github.io/spherex-archive-documentation/spherex-data-access/).
- [Specification](../references/specifications.md#on-demand-spherex-regions).
