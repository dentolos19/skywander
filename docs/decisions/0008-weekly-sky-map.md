# 0008. One persistent sky map with weekly comparisons

- Status: Superseded in part by 0020
- Date: 2026-10-11
- Naming amendment: [ADR 0014](0014-atlas-table-names.md) replaces `sky_` catalog table names with `atlas_` names.
- Workflow amendment: [ADR 0015](0015-combined-release-workflow.md) preserves the ingestion schedule in the combined release workflow.
- Supersedes: Default individual-observation product and rollout schedule in [ADR 0007](0007-automated-sky-catalog.md).

## Context

The user requested one navigable sky map instead of isolated region images. Bookmarks should move the camera without replacing the selected comparison. SPHEREx coverage is bounded and incomplete, but missing observations should not prevent visitors from exploring the reference sky.

## Decision

Use a persistent Aladin Lite sky camera with a static DSS2 reference background and progressive SPHEREx HiPS layers. Treat regions as camera bookmarks. Compare successive available completed-week mosaics at a compatible wavelength, displaying only coverage shared by both weeks.

Aladin supplies spherical navigation and progressive image layers for the requested map. The static background keeps navigation meaningful outside comparison coverage and through loading failures. Separate exploration and analysis modes let visitors browse without requiring a prepared comparison.

Weekly mosaics combine accepted calibrated contributions into dated layers for the connected atlas. Pixel-level wavelength selection includes usable detector regions that a center-only check would discard. Shared masks, measured registration, and stable brightness settings reduce presentation differences that could be mistaken for change.

Publish only fully assessed completed weeks and retain immutable revisions. This keeps capped runs, late releases, and interrupted publication from silently changing a saved comparison or presenting a partial week as complete.

### Alternatives Considered

The existing isolated observation viewer remains useful for explicit dataset links, but it does not provide the requested persistent map and bookmark behavior. Center-only wavelength selection remains in the observation path; it is insufficient for atlas exposures that contribute useful pixels away from their centers.

The original individual-dataset product is retained for compatibility rather than removed during atlas rollout.

## Consequences

Weekly mosaics need more processing, evidence, storage, and rendering coordination than individual previews. Week boundaries must remain distinct from source exposure times. Gaps and rejected patches remain visible instead of being filled. A full-sky reference map must not imply full-sky SPHEREx coverage, automated detection, or scientific certification.

### Status Notes

Accepted. Default weekly display and shared-only coverage are superseded by [ADR 0020](0020-latest-valid-atlas-snapshots.md). Explicit individual-observation links remain supported. Date note: Documentation revised 2026-10-11; local bootstrap was recorded on 2026-10-09.

### References

- [Sky Viewer behavior](../references/specifications.md#sky-viewer) and [shared interfaces](../references/specifications.md#shared-links).
- [Weekly atlas and HiPS contracts](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#weekly-atlas-and-hips-contracts).
- [System and operations](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#system-and-operations) and [validation](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#acceptance-and-remaining-validation).
- [Celestial-object exploration](0009-custom-celestial-object-exploration.md) and [publication sessions](0010-session-bound-pipeline-publication.md).
