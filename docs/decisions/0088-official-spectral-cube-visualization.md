# 0088. Visualize The Official DR1 Spectral Cube

- Status: Accepted
- Date: 2026-11-15
- Supersedes: The deferral of full spectral image browsing and RGB composites in [0086](0086-position-spectra-and-time-exploration.md). Its position-measurement contract remains.

## Context

The user requested all 102 SPHEREx image channels and false-color RGB composites while retaining on-demand processing. Individual Level 2 observations cover wavelength strips at different times; assigning arbitrary bins or filling missing measurements would imply spectral coverage that was not observed. IRSA publishes an official calibrated DR1 all-sky cube with 102 channels, native HEALPix tiles, IMAGE in MJy/sr, NHITS, FLAGS, spectral channel metadata, and a composite time span. Two cube channels, human labels 51 and 52, are intentionally blank.

## Decision

Prepare a requested sky cutout from the official DR1 FITS cube using bounded anonymous S3 reads. Retain all 102 channels and the official channel metadata on one TAN sky grid, together with hit coverage, flags, source identities, and the composite dates. Missing channels remain unavailable. The result is a DR1 composite, not an observation epoch or a simultaneous spectrum.

Derive user-selected RGB channels from the committed float cube, with explicit red, green, and blue mappings, a documented display stretch, and valid-pixel intersection. Retain physical channel values separately from the false-color preview. This avoids downloading sources again to change color mappings and keeps spectral browsing independent of the two-band timeline.

Use Aladin's WCS-aware image overlay for bounded PNG previews rather than generating a new full-sky HiPS survey for every channel. The float FITS is the calibrated data product; the PNG and RGB mapping are presentation products. See the [specification](../references/specifications.md#on-demand-scientific-products).

### Alternatives Considered

- Treating the existing per-exposure position spectrum as 102-channel imagery conflates point measurements, channel coverage, and observation times.
- Using archive PNG HiPS alone loses the calibrated dynamic range and cannot supply scientific float values for new RGB mappings.
- Rebuilding the official all-sky cube from raw observations on every request duplicates archive processing and substantially increases latency and resource use.

## Consequences

DR1 cube coverage and quality remain limited by the released product, including blank channels and archive artifacts. FLAGS are preserved; nonzero flags are not universally invalid because source-related flags can occur on real celestial objects. RGB colors describe selected infrared bands, not visible-light colors or a calibrated color classification. The time-mixed cube is excluded from temporal subtraction.

### Status Notes

Implementation and rollout status are recorded in the specification.

### References

- [Official SPHEREx Products](https://caltech-ipac.github.io/spherex-archive-documentation/spherex-data-products/).
- [IRSA Cloud Access](https://irsa.ipac.caltech.edu/cloud_access/).
- [On-Demand Product Queue](0087-on-demand-scientific-product-jobs.md).
