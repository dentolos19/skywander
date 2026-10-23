# 0023: Moving-object track viewer

Status: Accepted. Implemented and validated locally; production rollout is unverified.
Date: 2026-10-23
Supersedes: None. Implements the viewer follow-up from [0022](0022-moving-object-regions.md) and keeps the detection policy in [0001](0001-no-automated-detection-for-october.md).

## Context

[ADR 0022](0022-moving-object-regions.md) publishes every usable SPHEREx exposure of a moving-object region as its own frame and stores JPL's predicted positions of known asteroids and comets with each frame. Viewers could not see either result:

- No API exposed `metadata.known_objects`, so predictions existed only in the database.
- The retained observation viewer compares exactly two frames through `frameA`/`frameB`. The 29 Amphitrite region publishes 17 frames over six days in local validation, and one pair cannot show a trajectory or where the object is expected in each exposure.
- The map shows cumulative latest-valid snapshots around the North Ecliptic Pole. They overwrite older positions, and no moving-object region lies inside that atlas.

The challenge asks for a public tool that makes it easy for anyone to see how SPHEREx images change over time. A moving known asteroid is the clearest defensible example available before the October 31, 2026 prototype.

## Decision

Add a read-only track contract and a separate track page over the retained observation catalog.

- `/api/sky/track?region=…&freq=…&grid=…` returns every preferred published frame of one moving-object group in exposure order, capped at 100 frames. Each frame includes its preview URL, exact time, wavelength, coverage fraction, registration residual, provenance, warnings, and its JPL predictions with the `covered` flag. A stored `metadata.known_objects` value identifies a moving-object frame, so no table, migration, or pipeline change is needed. Frames whose grid, brightness scale, or registration anchor differ from the majority are hidden with a warning.
- The map catalog adds `tracks`, a summary of each published moving-object group with its region center and size. The SPHEREx Analysis panel links to them, and the atlas map draws each region, its predicted paths, and a marker that opens the track.
- `/track` shows one group: a frame slider with exact UTC times, step and playback controls, predicted-position rings with each object's predicted path, known-object cards that link to the JPL Small-Body Database, and per-frame evidence. Rings are solid where the exposure observed the predicted position and dashed where it did not. Every label says the positions are JPL predictions. `region`, `freq`, `grid`, and `frame` make the view shareable.
- An optional changes view subtracts the per-pixel median of all frames' previews, computed in the browser where at least three frames observed a pixel. Stationary stars mostly cancel, so a passing object stands out without a marker. Close-ups show the selected object's predicted patch in every frame, and a then-and-now comparison sets that patch beside the same sky from another exposure and their difference. All of these are visualizations cut from published previews: they produce no flags, rankings, or candidates.
- Identify Object in a frame converts the clicked pixel to ICRS through the grid's TAN projection and reuses the map's SIMBAD lookup.

A separate contract keeps the retained pair manifest and its `frameA`/`frameB` links unchanged, while reusing the provenance, private preview streaming, and publication rules that ADR 0022 chose the observation catalog for.

## Alternatives considered

- **Extending `/api/sky/manifest` to many frames:** The manifest is a pair contract. Its comparison block, pairwise registration offset, and pair validation do not describe a sequence, and existing links and tests depend on two frames.
- **Showing frames as map layers:** Each frame would need HiPS tiles from the pipeline, adding storage that ADR 0022 already constrained, and the region lies far from the atlas footprint. The existing 1° previews already show the frames at native resolution.
- **Difference images or candidate flags from the pipeline:** Those would add stored products and move toward the automated detection that ADR 0001 defers. Deriving the changes view in the browser from published previews adds no assets and makes no claim.
- **Predictions only, without the changes view:** Markers alone ask visitors to trust the prediction. The median view lets them see the moving source in SPHEREx pixels themselves.

## Consequences

- Visitors can follow a known asteroid frame by frame and check whether SPHEREx observed it at the predicted place, without reading FITS files.
- The page loads every frame preview at once so playback is smooth. Measure transfer size before configuring regions with many more frames.
- The changes view uses 8-bit, display-scaled previews. Clipped bright cores, uneven coverage, and SPHEREx's wavelength change across each exposure leave residuals, so it supports looking, not photometry or detection.
- `/track`, `/api/sky/track`, and the catalog's `tracks` field become public contracts to keep compatible. The map catalog runs one more query.
- Production needs the updated Worker and published moving-object frames; neither is verified by this decision.

## References

- [Track viewer specification](../specs.md#moving-object-track-viewer) and [viewer usage](../development.md#moving-object-frames).
- [Track contract and helpers](../../src/lib/atlas/track.ts), [catalog queries](../../src/lib/atlas/catalog.server.ts), [viewer](../../src/components/atlas-track-viewer.tsx), and [tests](../../tests/track.test.js).
- [JPL Small-Body Identification API](https://ssd-api.jpl.nasa.gov/doc/sb_ident.html) and [JPL Small-Body Database lookup](https://ssd.jpl.nasa.gov/tools/sbdb_lookup.html).
