# WCS reprojection used for frame alignment, not feature matching

**Historical Decision**: The pipeline details below were superseded by [ADR 0007](0007-automated-sky-catalog.md) on October 8, 2026. See the [current pipeline documentation](../../pipeline/README.md).

Two SPHEREx exposures of the same sky region land on different pixel grids — the satellite's pointing shifts slightly between observations, so the same star hits a different pixel each time. Before comparing frames, both must share a common pixel grid.

We chose WCS reprojection (`reproject_interp` from the `reproject` package) over feature-based alignment (detect stars, match centroids, fit affine transform) because:

- SPHEREx's fine astrometry pipeline (Section 3.2.8 of the Explanatory Supplement) already achieves sub-arcsecond WCS accuracy using Gaia DR3. The WCS headers are the authoritative coordinate solution.
- Feature matching requires a source detection step (photutils or SExtractor), which adds complexity and can fail on sparse or crowded fields.
- WCS reprojection is a single library call that handles rotation, scale, and distortion simultaneously.

The alternative (feature matching) would be preferred if WCS accuracy were unreliable (e.g. FINAST flag indicating poor astrometry). We log a warning if the FINAST header key is non-zero in future runs.

## Consequences

- `pipeline/scripts/align.py` owns this logic. Output is a common TAN WCS grid centred on the target position, at SPHEREx native pixel scale (~6.2 arcsec/px).
- Pixels outside the source frame footprint are set to NaN. Both output arrays share the same shape and WCS, so array subtraction produces a meaningful difference image.
- Residual registration offset is measured via phase cross-correlation (sigma-clipped, mean-subtracted). Seed pair result: 0.00 arcsec — WCS reprojection is geometrically exact.
- A warning fires if residual offset exceeds one pixel (6.2 arcsec). This would indicate a bad WCS on one of the frames.
