# 0100. Screen Motion Candidates With Measurement And Search Uncertainty

- Status: Accepted
- Date: 2026-11-15
- Supersedes: Extraction and wavelength-screening details in [0066](0066-automated-candidate-detection.md), and the shared candidate/image product version in [0093](0093-on-demand-candidate-searches.md). Their on-demand lifecycle and evidence policies remain.

## Context

The moment centroid clips negative noise and does not use the available variance image. Poor source fits can acquire very large uncertainties and join unrelated stationary groups. The fixed 1 arcsec/hour common-motion tolerance can veto real slow movers over multi-day baselines. A straight-line fit can also confuse detector-dependent centroid offsets with motion. Ranking scores have no measured probability calibration.

Primary research and controlled real-image experiments are recorded in [the accuracy study](../references/motion-candidate-accuracy.md). The user authorized research and detector improvements, while keeping processing on demand.

## Decision

Retain the existing bounded search and independent product queue. Use variance-aware, pixel-integrated Gaussian position fits with explicit fit rejection, and exclude unreliable centroids before registration and linking. Keep this model explicitly approximate: it is not the official calibrated ePSF and does not remove resampling correlations or all chromatic biases.

Compare velocities using their fitted uncertainties and a baseline-scaled positional floor. Require motion evidence after fitting separate positional offsets for each detector band. Add a nominal search-size significance screen, clearly distinguished from a calibrated false-discovery probability. Screen tracks explained by repeated stationary counterparts: multi-day linking can otherwise chain different stars into a significant apparent trajectory. One background-star crossing alone does not reject a track. Use frozen, checksummed real-image injections and stationary replays to measure recovery, positional error, and false alerts separately. Unknown sky tracks must never be labeled false solely because no catalog match exists.

Version candidate products independently with the detector version in `processing-version.json`. Keep the existing image-product version and immutable completed products readable. No schema migration, new queue, dependency, binding, secret, automatic image processing, or automatic candidate search is introduced.

### Alternatives Considered

Only increasing the original significance threshold leaves biased centroids, chromatic confounding, and the slow-mover veto in place. A learned classifier lacks a labeled sky dataset. Native calibrated ePSF fitting is a stronger eventual astrometric model, but transporting the spatially varying native ePSF through the current reprojection requires separate implementation and evidence. Extending the date cap alone would not supply a parallax or accelerated-motion model.

## Consequences

Some faint, blended, poorly modeled, or wavelength-confounded sources are deliberately withheld from the review queue. Rejected position-fit counts remain in run summaries. Full-sky precision, completeness, and absolute astrometric calibration remain unestablished. The benchmark labels and limitations must accompany every accuracy claim.

Candidate version 3.0.0 creates a distinct immutable search identity. Image products retain version 2. A compatible current-region generation can be searched again without rebuilding imagery; a generation from an older region-processing version still requires reloading under the existing admission guard. Drain old workers before admitting the new detector; old completed results remain readable, and new searches use the same generation-bound inventory, shared five-worker cap, quotas, leases, and budgets.

### Status Notes

Deployed to production on November 15, 2026; fresh candidate processing deferred at the user's request. See [the rollout record](../guides/deployment.md).

### References

- [Research And Measurement Protocol](../references/motion-candidate-accuracy.md).
- [Candidate Specification](../references/specifications.md#candidate-detection).
- [Source Fitting](../../src/backend/source_detection.py), [Association](../../src/backend/track_association.py), [Validation](../../src/backend/candidate_validation.py).
- [Offline Benchmark](../../tests/benchmark_candidates.py), [Accuracy Controls](../../tests/test_candidate_accuracy.py).
