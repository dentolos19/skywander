# 0086. Explore DR1 And QR3 Measurements At A Selected Position

- Status: Accepted
- Date: 2026-11-15
- Spectral-image amendment: [0088](0088-official-spectral-cube-visualization.md) adds official DR1 cube browsing and RGB composites. The exploratory position-measurement contract remains.
- Supersedes: The QR3-only discovery scope in [0074](0074-on-demand-spectrum-in-container-server.md). Its bounded synchronous container and cache boundaries remain.

## Context

The Navigator's [challenge guidance](https://github.com/nasa/spaceapps/discussions/2217) identifies spectral and brightness changes as useful public exploration. The current spectrum fits individual QR3 exposures at the map center, while imagery can include DR1. Moving the map changes the next measurement position, and viewing mixed wavelengths against time could falsely suggest variability.

## Decision

Extend the existing bounded spectrum service to DR1 and QR3 exposures, deduplicate repeated observations and revisions, and retain source/release provenance. Advance its measurement engine and cache identity together. Keep anonymous S3 section reads, live discovery with indexed fallback, quality masks, uncertainty handling, and existing resource limits.

Let visitors explicitly select a sky position and request measurements. Reuse the returned points for a wavelength view and a time view restricted to nearby measured wavelengths on the same detector. Show exact measurement dates, wavelengths, uncertainties, and flags; do not interpolate missing points or infer a variability significance.

These are exploratory per-exposure measurements, not a guaranteed simultaneous 102-channel spectrum. WCS-WAVE wavelengths are approximate visualization values; the official product guide specifies CWAVE/CBAND calibration data for scientific wavelength analysis. The existing empirical five-percent allowance was evaluated on QR3 stars and is not independent DR1 validation.

### Alternatives Considered

- Keeping QR3 alone excludes otherwise compatible DR1 observations from this exploration workflow.
- Adding a separate photometry job and table duplicates the existing bounded service and is unnecessary for plotting already-returned points.
- Combining every wavelength in a light curve conflates spectral shape with time variability.
- Manufacturing 102 bins or an RGB image from missing or mismatched channels would imply observations the archive did not provide.

## Consequences

More observations can reach the unchanged 120-exposure limit, requiring shorter intervals. Fixed positions are not proper-motion/parallax tracks. Similar passbands can still differ, so visual changes require scientific review. No region-processing version, database migration, or durable image product is introduced. Historical spectrum cache entries must not be reused by the new engine.

### Status Notes

Implementation is local; not deployed.

### References

- [Spectrum Specification](../references/specifications.md#on-demand-spectrum).
- [Worker Operations](../../src/backend/README.md#on-demand-spectrum).
- [Official Spectral Image And Wavelength Products](https://caltech-ipac.github.io/spherex-archive-documentation/spherex-data-products/).
- [Live Discovery With Indexed Fallback](0083-live-irsa-with-index-fallback.md).
