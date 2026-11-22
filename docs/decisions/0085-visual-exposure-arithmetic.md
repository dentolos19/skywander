# 0085. Compare Individual Exposure Display Pixels In The Browser

- Status: Accepted
- Date: 2026-11-15
- Calibrated-product amendment: [0089](0089-calibrated-epoch-subtraction.md) adds separate scientific subtraction. This display-only operation and its limitations remain.
- Supersedes: The deferral of visual subtraction in [0065](0065-browser-comparison-and-display-tools.md), for individual exposure previews only. Existing cumulative snapshot comparisons remain.

## Context

The Navigator's [challenge guidance](https://github.com/nasa/spaceapps/discussions/2217) calls for accessible time comparisons. The app already supports blink, fade, and red/cyan cumulative snapshots. These retain older valid pixels and are not independent epoch measurements. The existing generation-owned exposure sprite provides bounded individual frames on a common sky grid and display stretch.

## Decision

Add normalized addition and signed subtraction of two selected exposure previews in the browser, using only their mutually valid pixels. Keep playback and immutable generation ownership. Explain the operation, timestamps, wavelength ranges, coverage, and missing overlap alongside the image.

Treat these as qualitative operations on clipped eight-bit display values, not calibrated flux arithmetic, a signal-to-noise improvement, or evidence of motion or variability. This reuses the published sprite without raw FITS reads, new processing jobs, storage, or dependencies. It fits public visual exploration while retaining a clear scientific boundary.

### Alternatives Considered

- Retaining only blink and fade omits the requested visual arithmetic despite having suitable bounded previews.
- Subtracting cumulative map layers obscures their retained older pixels and is not supported by Aladin's blending interface.
- Calibrated FITS subtraction needs matched wavelength responses, masks, registration, PSFs, variance, and a distinct scientific product. Display previews cannot supply those guarantees.

## Consequences

The browser does bounded work on two frames of at most 640 pixels per side. Non-overlap stays transparent and an empty intersection is reported explicitly. Wavelength changes, saturation, display clipping, and registration differences can create residuals. No processing-version or database migration is required because stored science products do not change.

### Status Notes

Implementation is local; not deployed.

### References

- [Exposure Comparison Specification](../references/specifications.md#region-exposure-playback).
- [Generation-Owned Exposure Playback](0068-region-exposure-playback.md).
- [Baseline-Spanning Previews](0079-baseline-spanning-exposure-previews.md).
