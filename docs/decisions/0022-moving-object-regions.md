# 0022. Moving-object regions with JPL known-object predictions

- Status: Accepted
- Date: 2026-10-20
- Supersedes: None. Extends the retained observation catalog in [0007](0007-automated-sky-catalog.md) and keeps the detection policy in [0001](0001-no-automated-detection-for-october.md).
- Registration amendment: [0024](0024-anchor-relative-registration.md) supersedes the evolving registration reference with anchor-relative coverage.
- Retry amendment: [0025](0025-moving-frame-retries.md) supersedes unrecorded cross-run deferral with coverage-dependent retry records.
- Viewer amendment: [0041](0041-retire-preprocessed-viewer.md) retires the individual-frame frontend. Scientific processing and observation APIs remain available.

## Context

The team agreed that each member configures sky regions likely to show moving objects and presents SPHEREx imagery of them. Storage already holds about 13 GB, so regions must stay small rather than covering more of the sky.

The existing products cannot show a moving object:

- The atlas and its region bookmarks surround the North Ecliptic Pole. Asteroids concentrate near the ecliptic, and on October 20, 2026 JPL's Small-Body Identification API found no known object brighter than V 19 in the North Ecliptic Pole region at an August 7, 2026 exposure time.
- Atlas snapshots and retained observations use 0.005 µm wavelength groups. SPHEREx's linear variable filters place such a group on a thin strip of each exposure, so a moving object is rarely inside it. Latest-valid snapshots also overwrite an object's earlier position.
- The retained observation path requires 90% region coverage and registers each frame to one stored reference. SPHEREx sweeps across a field, so most exposures cover only part of a 1° region. For asteroid 29 Amphitrite (V ≈ 10.9), IRSA returned 20 detector-1 exposures overlapping a 1° region from August 5–11, 2026. None passed the existing rules; those reaching the coverage check covered 32–64% of the region.

## Decision

Add opt-in `moving_objects = true` regions to `scripts/config.toml`. Process them with the retained observation catalog (`atlas_observations`, `sky/` keys in bucket `main`, and the existing observation APIs) during every default run, alongside the atlas.

- A moving-object region may use a wavelength group spanning a detector band, up to 1.5 µm, so each exposure contributes one whole frame.
- A frame needs at least 25% valid region coverage, with the region center on the exposure. It registers against the combined coverage of earlier accepted frames, needs at least 10% overlap, and keeps the 0.5-pixel residual limit. Without a published frame, the widest exposure anchors the group. A frame that does not yet overlap accepted coverage waits for a later run instead of being rejected.
- Keep `OVERFLOW` and `OUTLIER` pixels in moving-object frames while masking every other quality-bad bit. On real Amphitrite exposures, the asteroid's core carried `OVERFLOW` (at least 5% nonlinearity) and, on August 7, `OUTLIER` on up to 13 of 25 pixels. The standard mask therefore replaced the moving object with a hole.
- Before publishing each frame, the pipeline asks JPL's Small-Body Identification API which known small bodies brighter than V 19 lie in the region at the mid-exposure time. It passes SPHEREx's recorded geocentric position and velocity, falling back to Earth's center when a header lacks them. Predicted positions, magnitudes, rates, and whether the frame actually covers each position are stored in the frame's metadata on the output grid. A failed lookup leaves the frame unpublished and retryable, because catalog rows are immutable.
- Predictions are reference information, not detections. Viewer text and evidence must say so, consistent with ADR 0001.

This reuses a catalog that already preserves per-exposure source files, aligned images, previews, exact timestamps, and provenance. The first configured region follows 29 Amphitrite across its August 2026 track.

### Alternatives Considered

- **More atlas footprints or latest-valid snapshots:** Snapshots overwrite older positions, narrow wavelength groups rarely capture a moving object, and 3° footprints add storage. Neither shows the frame-to-frame motion the challenge asks for.
- **A new moving-object table and API:** It would duplicate the observation catalog's provenance and publication rules and widen the platform contract before the viewer needs it.
- **Keeping the 90% coverage rule with smaller regions:** Amphitrite's track spans about 0.7° during the visit. Even the 1° region produced no frame with 90% coverage.
- **SkyBoT (IMCCE) for predictions:** It was used to survey candidate fields. JPL's API accepts SPHEREx's recorded geocentric state vector directly and is NASA's small-body service, so frames use JPL.
- **Automated difference-image detection:** ADR 0001 still defers it until thresholds are scientifically validated.

## Consequences

- Moving-object frames appear in the existing observation catalog, so the explicit `frameA`/`frameB` viewer can compare two of them now. The map's moving-object views and API exposure of predictions are follow-up viewer work.
- Each lookup took about 27 seconds during local validation, which adds to ingestion time. The 100-source cap applies separately to the atlas and to moving-object regions.
- Each frame stores its source cutout, aligned image, and preview. Measure storage per region against the monthly budget before adding many regions.
- Retained `OUTLIER` pixels can also show genuine artifacts, and `OVERFLOW` cores are mildly nonlinear. Frames are for visual tracking, not photometry.
- Registration residuals are measured against accepted coverage rather than one reference frame. Frames whose region center lies off the exposure are rejected, so some edge exposures are lost.
- Ingestion now depends on JPL availability for moving-object regions; failures retry on later runs and do not affect the atlas.

### Status Notes

Implemented and validated locally against real SPHEREx and JPL data; database/storage publication and production rollout are unverified.

### References

- [Moving-object region specification](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#moving-object-regions) and [pipeline guide](https://github.com/dentolos19/skywander/blob/5428c80/src/backend/README.md#moving-object-regions).
- Historical implementation: `scripts/moving_objects.py`, `scripts/known_objects.py`, and `tests/test_known_objects.py`, retired by [0044](0044-retire-preprocessing-paths.md).
- [JPL Small-Body Identification API](https://ssd-api.jpl.nasa.gov/doc/sb_ident.html) and [SkyBoT cone search](https://ssp.imcce.fr/webservices/skybot/api/conesearch/).
- [The SPHEREx Satellite Mission](https://arxiv.org/abs/2511.02985) for survey pointing and deep-field cadence.
