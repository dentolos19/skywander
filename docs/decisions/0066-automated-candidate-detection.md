# 0066. Automated candidate detection for moving-object regions

- Status: Superseded in part by 0054
- Date: 2026-11-10
- Amendment: Extraction, measurement screening, and the soft wavelength check are superseded by [0100](0100-uncertainty-aware-motion-candidates.md). The original decision is retained below.
- Supersedes: The detection policy of [0001](0001-no-automated-detection-for-october.md). Known-object predictions from [0022](0022-moving-object-regions.md) stay reference information.

## Context

ADR 0001 deferred automated detection because the team could not calibrate thresholds responsibly. Since then, moving-object regions ([0022](0022-moving-object-regions.md), [0024](0024-anchor-relative-registration.md)) publish aligned per-exposure frames with exact times, stored registration shifts and JPL predictions for every known object brighter than V 19. That is enough evidence to validate a detector against known objects, and the challenge asks for help noticing what moves.

The data constrains the method:

- Flux is not comparable between exposures, because each source lands on a different wavelength in each frame. Motion has to be decided from positions.
- Frames keep an unsubtracted zodiacal gradient, have no PSF layer, and keep `OVERFLOW`/`OUTLIER` pixels on purpose.
- Speeds span orders of magnitude, so one search radius cannot serve both an asteroid and a distant planet.
- Region frames are on one fixed grid, with a stored sub-pixel shift per frame. The aligned FITS keeps only a validity mask, so the reason a pixel was flagged lives in the stored source cutout.

## Decision

Add a detection step after moving-object processing, in four stages, with fixed rules deciding status and an unsupervised score ordering the review queue.

1. **Extraction.** Per frame: local background and noise on a coarse grid, peaks at SNR ≥ 5, a PSF measured from the frame's own bright isolated stars, and centroid uncertainty from FWHM and SNR.
2. **Association.** Work on a tangent plane in arcseconds. Remove stationary sources first, then link the rest with velocity-gated linear prediction and Hungarian assignment, so one radius is not needed. Registration error is measured from each frame's stationary stars and included in every uncertainty.
3. **Ranking.** Describe every track, stationary stars included, so "normal" is defined by the field. Compare a motion-only sort, a robust z-score, Isolation Forest and Local Outlier Factor. The model never decides a status.
4. **Validation.** A rule engine sets one of four statuses in a fixed order. Investigation priority is separate from the anomaly score.

Candidates are labelled "Unassociated candidate", never "discovery". Known asteroids, injected fake movers and false tracks are used only to evaluate, never to train.

This beats the alternatives because the motion decision stays explainable and testable, and a failure in the learned part cannot create or hide a status.

### Alternatives Considered

- **Fixed-radius nearest-neighbour linking.** Rejected as the main method: a wide radius links unrelated stars and a narrow one loses fast movers. It remains as an ablation baseline.
- **Difference imaging against a reference.** Rejected: wavelength differs per frame, so frames are not subtractable.
- **Learned detector (autoencoder or classifier).** Rejected for now: one region and about 20 frames give too little data to train or validate one honestly, and there are no labels.
- **Score detections first, then link.** Rejected: a track gives the evidence that matters (fit quality, count, consistency), so detection features roll up into track features.

## Consequences

- Adds `scikit-learn` and a Python step that never fails ingestion. Failures are counted as `candidates_failed`, not `failed`.
- Sensitivity is limited by SNR ≥ 5 per-frame detections and three or more exposures. The injection completeness curve states the real limit; nothing here supports a claim about undiscovered planets.
- `OVERFLOW`/`OUTLIER` overlap raises a warning rather than rejecting, so a bright real mover can rank Medium instead of High.
- Detector axis alignment (rows/columns) cannot be tested on the sky-aligned grid, so that artifact check is not implemented.
- Thresholds are starting values tuned on synthetic scenes. Real-frame tuning and assessment in a second region remain open. The integrated worker reached production on November 13, 2026; see the [rollout record](../guides/deployment.md).

### Status Notes

Accepted. The moving-object-region scope and entry point are superseded by [0054](0054-request-scoped-candidate-detection.md); the four stages, statuses, and labelling policy remain.

### References

- [Candidate detection specification](../references/specifications.md#candidate-detection) and [worker guide](../../src/backend/README.md#candidate-detection).
- Catalog and API: [0067](0067-run-scoped-candidate-catalog.md).
- Code: [source_detection.py](../../src/backend/source_detection.py), [track_association.py](../../src/backend/track_association.py), [anomaly_detection.py](../../src/backend/anomaly_detection.py), [candidate_validation.py](../../src/backend/candidate_validation.py), [detect_candidates.py](../../src/backend/detect_candidates.py), tests in [test_candidates.py](../../tests/test_candidates.py).
