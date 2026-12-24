# 0005. Use position-specific wavelength calibration

- Status: Superseded by 0007
- Date: 2026-10-11

## Context

SPHEREx wavelength varies across the detector. The same sky position can land on different detector pixels in different exposures, so a shared band label does not establish a comparable wavelength at that position. The image header alone does not supply that pixel measurement.

## Decision

Evaluate wavelength and bandwidth at the comparison position using the FITS spectral calibration. The original implementation interpolated WCS-WAVE control points to give the evidence panel a position-specific value.

This provided more relevant evidence than a coarse discovery band and supported rejecting or warning about incompatible comparisons. ADR 0007 later replaced the hand-interpolated lookup with native spectral WCS evaluation.

### Alternatives Considered

Using only SIA BAND metadata would treat a broad detector band as if it described the target pixel. Using only the IMAGE header would omit the required position-specific calibration. The original record also identified detailed spectral calibration as necessary for claims beyond visualization.

## Consequences

Comparisons depend on readable spectral calibration and must expose wavelength variation. The historical interpolation supported a visual tool, not certified photometry. Its accuracy estimates and seed-pair results were prototype observations rather than general scientific guarantees.

### Status Notes

Historical interpolation implementation superseded by [ADR 0007](0007-automated-sky-catalog.md) on 2026-10-08. Date note: Original decision date not recorded; documentation revised 2026-10-11.

### References

- [Historical calibration and alignment](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#historical-calibration-and-alignment).
- [Current observation calibration](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#observation-catalog-and-source-contracts).
- [Weekly atlas implementation](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#weekly-atlas-and-hips-contracts).
