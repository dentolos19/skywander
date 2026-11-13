# 0054: Candidate detection for on-demand region requests

Status: Accepted. The inline execution and stored detection-frame design are superseded by [0057](0057-isolated-candidate-work.md); full-band analysis and the request scope remain. Included in the November 13, 2026 production deployment; the first version-7 request failed during discovery; its cause was not established. See the [rollout record](../deployment.md#integrated-exploration-rollout--november-13-2026).
Date: 2026-11-12
Supersedes: The moving-object-region scope and entry point of [0035 (candidate detection)](0066-automated-candidate-detection.md). Its four stages, statuses, and "never a discovery" policy remain.

## Context

[ADR 0066](0066-automated-candidate-detection.md) attached detection to fixed moving-object regions. [ADR 0044](0044-retire-preprocessing-paths.md) retired those regions, so the detector had no caller, read a dropped table, and could not import. The on-demand worker ([0035 (on-demand regions)](0035-on-demand-spherex-regions.md), [0038](0038-cloudflare-region-worker.md)) is now the only processing path, and the user asked for detection on any selected region.

The on-demand imagery is unsuitable as detector input. A request keeps a 0.005 µm band, which is a thin strip of each exposure, so an object rarely appears in the kept pixels three times. Detection decides motion from positions and needs each exposure's whole overlap with the region.

## Decision

Run the existing four stages inside the on-demand worker, once per request generation, on a separate full-band frame per exposure.

- While a source cutout is on disk, the assessment also writes a detection frame: every calibrated wavelength, on the request grid, with the same per-pixel quality mask as the imagery. Snapshots never read it. The cutout accept rule keeps exposures that overlap the region even when the narrow band misses it.
- Detection runs after snapshots and before publication. It reports one of `complete`, `incomplete`, `skipped`, or `failed`, each with a reason, and never fails the imagery. Only a lost lease stops it.
- Frames are capped at 150 per run and detection has its own time allowance inside the 30-minute attempt. A run beyond the cap searches the earliest frames and is `incomplete`; a run out of time is `skipped`.
- The scientific processing version becomes 6, so new requests get detection frames through the existing version mechanism ([0050](0050-versioned-region-jobs.md)).

This reuses the detector and the worker unchanged in their core, and costs no extra FITS reads.

## Alternatives considered

- **Detect on the narrow-band fragments.** Rejected: no new products, but too little per-exposure coverage to link three detections.
- **Rebuild frames from stored cutouts at detection time.** Rejected: it re-downloads every cutout, and cutouts were only stored when the narrow band was accepted.
- **A separate detection job and queue.** Rejected: a second lease and failure model for work that fits in the existing attempt.

## Consequences

- Each accepted exposure stores one more FITS file and counts against the 2 GiB output budget. More exposures are retained, because the narrow band no longer gates the cutout.
- Requests created under version 5 keep their imagery but have no detection run; the viewer says they were not searched. Older workers must be drained before version-6 requests are admitted.
- Sensitivity limits are unchanged: SNR 5 per frame, three exposures, one detector band, at most 31 days. Thresholds were tuned on synthetic scenes; see the dated real-data results in [development notes](../development.md#candidate-detection-on-real-regions-november-12-2026).
- The detection frame interpolates across pixels of different wavelength. It is for positions, not photometry.

## References

- [Specification](../specs.md#candidate-detection), [worker guide](../../src-worker/README.md#candidate-detection).
- Storage and API: [0055](0055-generation-scoped-candidate-catalog.md). Known objects: [0056](0056-time-boxed-known-object-lookup.md).
- Code: [detect_candidates.py](../../src-worker/detect_candidates.py), [detection_frames.py](../../src-worker/detection_frames.py), [atlas_run.py](../../src-worker/atlas_run.py), [worker.py](../../src-worker/worker.py); tests in [test_candidates.py](../../tests/test_candidates.py).
