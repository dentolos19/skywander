# 0006. Align comparisons through WCS reprojection

- Status: Superseded in part by 0007
- Date: 2026-10-11

## Context

Exposures of the same sky region can use different pixel grids because the pointing, rotation, and scale differ. Comparing their raw pixel positions would confuse geometric differences with changes in the sky. The source headers provide the celestial coordinate solution.

## Decision

Use that WCS solution to reproject exposures onto a common sky grid and measure residual registration separately. The original record favored this approach because it could handle rotation, scale, and distortion without adding a source-detection and matching pipeline.

The recorded rationale relied on SPHEREx astrometry as the starting coordinate solution. It did not make reprojection alone proof of scientific equivalence or exact registration.

### Alternatives Considered

Feature-based alignment would detect sources, match centroids, and fit a transform. It adds dependencies and can fail in sparse or crowded fields. The original record identified unreliable WCS as a reason to revisit that alternative.

## Consequences

Bad astrometry or unmeasurable stationary structure can still make a comparison unsuitable. Missing coverage must stay visible, and measured residuals need an acceptance rule. ADR 0007 strengthened masking and registration rejection instead of relying on the original warning-only behavior.

### Status Notes

Historical alignment implementation superseded by [ADR 0007](0007-automated-sky-catalog.md) on 2026-10-08. WCS reprojection remains. Date note: Original decision date not recorded; documentation revised 2026-10-11.

### References

- [Historical calibration and alignment](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#historical-calibration-and-alignment).
- [Current observation calibration](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#observation-catalog-and-source-contracts).
- [Weekly atlas implementation](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#weekly-atlas-and-hips-contracts).
