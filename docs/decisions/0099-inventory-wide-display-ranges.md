# 0099. Use Inventory-Wide Display Ranges

- Status: Accepted
- Date: 2026-11-15
- Refines: [0065](0065-browser-comparison-and-display-tools.md).

## Context

The first cumulative date fixed the PNG stretch for later observations. A later exposure at a different infrared wavelength could have a much higher background and clip into a large white band. Lowering browser contrast could not recover values already clipped into PNG pixels.

## Decision

Record finite-pixel first/99th percentiles with each accepted fragment. For a new generation and wavelength selection, use the minimum lower bound and maximum upper bound across its frozen accepted inventory for every cumulative date. Keep float FITS values unchanged. Default browser display to full-range contrast and Asinh. Cross-request PNG comparisons require identical recorded display ranges as well as the existing scientific and geometry compatibility checks.

### Alternatives Considered

Changing only browser contrast cannot undo published clipping. Independently stretching each date makes visual changes harder to interpret. Background subtraction or per-band normalization would change the physical image model and needs separate scientific validation.

## Consequences

Later backgrounds remain representable while dates within the generation share a scale. Bright and faint features may need manual adjustment; broadband background differences still do not establish variability. Some cross-request visual comparisons are unavailable when their scales differ. Processing version 13 separates the new publication behavior from immutable older images.

See [the specification](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#production-reliability-corrections).

### Status Notes

Deployed to production on November 15, 2026.
