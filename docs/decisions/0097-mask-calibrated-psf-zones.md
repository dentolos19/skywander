# 0097. Mask Calibrated PSF Zones

- Status: Accepted
- Date: 2026-11-15
- Refines: [0089](0089-calibrated-epoch-subtraction.md).

## Context

All 17 sampled exposures in a production subtraction request were excluded because the requested field crossed effective-PSF zones. Rejecting the entire rectangular field discarded pixels for which the chosen local PSF was valid, without exposing a useful reason to the visitor.

## Decision

Choose the calibrated PSF nearest the requested field center and mask native pixels assigned to other PSF zones before reprojection. Retain common masks, wavelength and bandpass compatibility, independent observations, bounded convolution support, registration, PSF-shape, and minimum-overlap gates. Publish per-epoch exclusion counts by reason and pair rejection reasons when no result qualifies. Keep the requested TAN geometry; usable coverage can be smaller.

### Alternatives Considered

Relaxing the PSF checks or applying the center PSF across other zones would weaken the scientific contract. Automatically moving or shrinking a user's field would change its meaning. Spatially varying PSF convolution is a separate, substantially larger implementation.

## Consequences

A zone boundary alone no longer rejects the whole field. Some requests still correctly produce no image because the remaining calibrated pixels or reference stars are insufficient. Reasons guide a different channel, period, or region; they are not an instruction to relax scientific thresholds. Product version 2 and difference algorithm 2 distinguish these outputs from prior attempts.

See [the specification](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#production-reliability-corrections).

### Status Notes

Deployed to production on November 15, 2026.
