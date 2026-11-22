# 0089. Subtract Independent Calibrated Exposure Epochs

- Status: Accepted
- Date: 2026-11-15
- Supersedes: The deferral of calibrated subtraction in [0085](0085-visual-exposure-arithmetic.md). Its qualitative preview comparison remains available.

## Context

Eight-bit previews and cumulative newest-valid snapshots cannot support calibrated subtraction. The official DR1 cube combines observations over a long interval and has no per-epoch variance product. Level 2 images provide surface brightness, variance, flags, zodiacal models, native WCS, and effective PSFs. Their WCS-WAVE lookup is intended for visualization; scientific wavelength selection requires matching CWAVE/CBAND calibration arrays.

## Decision

Compute B minus A from an independent Level 2 exposure pair selected within disjoint observation intervals in one official spectral channel. Deduplicate physical observation/detector revisions, verify that the fixed CWAVE/CBAND calibration revision has an exactly matching embedded WCS-WAVE table, and use common masks, zodiacal/background policy, registration, and PSF matching on a bounded local field. Reject inputs that cannot meet the supported calibration or overlap requirements instead of publishing an apparently scientific result. The bounded pair search is not an all-exposure epoch stack; retain the exact selected times and search coverage.

Keep arithmetic in MJy/sr and publish float difference, propagated marginal statistical variance, masks, source and calibration provenance, and a separately stretched signed preview. Account for the linear reprojection and convolution operators together when calculating marginal variance, because interpolated neighboring pixels share native noise. Do not label the result as a detection significance or claim complete uncertainty accounting: output pixels remain correlated, and calibration, PSF, and background-model systematics are not a full covariance model.

Run this work through the [on-demand scientific queue](0087-on-demand-scientific-product-jobs.md). Restrict the initial supported local field rather than applying a single PSF across an arbitrarily large sky region. The [specification](../references/specifications.md#on-demand-scientific-products) defines the implemented limits and quality gates.

### Alternatives Considered

- Subtracting PNG values discards physical units and uncertainty and remains a separate qualitative tool.
- Subtracting cumulative snapshots or a DR1 cube from an epoch mixes observation times and can reuse the same exposures on both sides.
- Reporting variance after interpolating its diagonal alone would ignore noise covariance introduced before PSF convolution.
- Unrestricted deconvolution would amplify noise and introduce additional model assumptions; local common-PSF matching is more suitable for the supported first workflow.

## Consequences

Some apparently available fields, channels, or date pairs will be rejected for insufficient common usable pixels or unmatched calibration/PSF information. Exact table equality validates the shared spectral lookup, but does not independently resolve the upstream calibration UUID in exposure HISTORY; preserve that limitation with the fixed calibration key and ETag. A calibrated residual is evidence to investigate, not a confirmed variable or moving object. Exact source identity and epoch provenance must remain available. Wider spatial support, all-exposure epoch stacks, refined background/PSF models, proper-motion tracking, and scientific uncertainty certification are separate future work.

### Status Notes

Implementation and rollout status are recorded in the specification.

### References

- [Official Spectral Image And Calibration Products](https://caltech-ipac.github.io/spherex-archive-documentation/spherex-data-products/).
- [Visual Exposure Arithmetic](0085-visual-exposure-arithmetic.md).
- [DR1 Spectral Cube](0088-official-spectral-cube-visualization.md).
