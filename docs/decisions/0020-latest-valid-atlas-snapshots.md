# 0020. Latest Valid Atlas Snapshots With a Date Slider

- Status: Accepted
- Date: 2026-10-15
- Amendment: [0035](0035-on-demand-spherex-regions.md) scopes new snapshots to requested regions and adds optional cached-region outlines. Latest-valid scientific composition and immutable legacy URLs remain.
- Amendment: Relevant generation defaults are superseded by [the November 3 decision](0034-bounded-atlas-cells.md); original rationale remains below.
- Integration: Renumbered from the feature branch’s ADR 0012 on 2026-10-17 to preserve main’s existing decision numbers.
- Supersedes: Default weekly comparison display and shared-only coverage in [0008](0008-weekly-sky-map.md). Its spherical camera, bookmarks, reference background, and retained comparison products remain.

## Context

The user wants a continuous region built from the latest available SPHEREx images, with a slider for moving through time. Weekly comparisons expose only the intersection of two weeks. The July 20/27, 2026 pair covers about 27% of the configured atlas even though each week covers 51–55%. All 1,193 discovered source revisions were assessed in the verified October 12 catch-up, so processing the same backlog again cannot fill those comparison gaps.

## Decision

Publish cumulative daily snapshots at each configured wavelength. Each pixel uses the newest valid, calibrated source available through the snapshot's observation cutoff. New images replace older pixels where valid and retain older coverage beneath their holes. Start at the newest published snapshot and use a discrete date slider to select older immutable snapshots. Remove weekly selectors, A/B controls, blinking, and coverage outlines from the map.

Reuse assessed source fragments and their fixed celestial grid. Integrate with the current `atlas_snapshots` table, private `atlas` bucket, and version-rooted key layout from [ADR 0017](0017-root-atlas-keys.md). Preserve main’s dependency caches, event triggers, and cancellation policy. Keep an observation-time plane in the aligned FITS and exact source timestamps in metadata. A snapshot represents multiple exposure times rather than a single exposure or a measured change. Upload every snapshot asset before committing its catalog row. Preserve previous revisions and the existing observation and weekly APIs.

### Alternatives Considered

A wider wavelength band could fill more sky but would combine different spectral measurements. The user chose latest imagery instead of week selection. A static cumulative background below weekly blinking would retain the comparison intersection and week controls the user asked to remove. Coloring coverage polygons would not add imagery and was reverted.

## Consequences

Coverage grows as valid observations accumulate, but unobserved or rejected pixels remain transparent. The result is a temporal composite and cannot be treated as an instantaneous observation or motion comparison. Wavelength limits, quality masks, and native WCS reprojection remain enforced. The pair-specific residual-registration gate remains with the retained weekly comparisons; snapshots do not claim that validation. Daily assets increase storage and initial bootstrap work. Subsequent runs reuse unchanged revisions and the last compatible aligned snapshot as a checkpoint. Late source revisions rebuild affected dates without altering existing links.

### Status Notes

Local implementation; production rollout is not yet verified.

### References

- [Snapshot specification](../references/specifications.md#latest-valid-atlas-snapshots).
- [Pipeline operations](../references/specifications.md#latest-valid-atlas-snapshots).
- [Viewer usage](../guides/development.md).
