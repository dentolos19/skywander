# 0039. Use On-Demand Controls in the Atlas Viewer

- Status: Accepted
- Date: 2026-11-09
- Directory amendment: [0040](0040-public-region-directory.md) replaces cached-region selection within Layers with a public Regions panel and removes the empty timeline prompt.
- Supersedes: The fixed-bookmark Analysis panel and global snapshot fallback in [0020](0020-latest-valid-atlas-snapshots.md) and [0034](0034-bounded-atlas-cells.md). Refines the viewer controls from [0035](0035-on-demand-spherex-regions.md).

## Context

The first on-demand implementation retained an Analysis panel containing the old fixed northern bookmarks and wavelength selector, alongside separate loading controls. The user requested removing the old preprocessing-dependent features, replacing the Analysis panel content with the loading form, and moving cached regions into Layers.

## Decision

Use Analysis for the on-demand region form, processing status, and recovery actions. Use Layers for cached-region visibility and selection. Show both SPHEREx features only in SPHEREx Analysis mode. Keep the Analysis heading fixed and place its form and status inside the shared ScrollArea, constrained to available viewport height.

The default atlas viewer displays SPHEREx imagery only for an on-demand request. Without one, show the reference sky and a loading prompt. Remove the old fixed-region and wavelength controls; choose a wavelength in each new request. New requests start with one UTC observation day to avoid the previously overbroad default. Keep request-scoped timelines and evidence.

### Alternatives Considered

Separate floating loading and cached-region buttons duplicate the existing Analysis and Layers controls. Retaining fixed bookmarks and automatic legacy imagery makes the old preprocessing workflow appear to be the normal product path.

## Consequences

Snapshot-only atlas links without an on-demand request show the reference sky. Stored legacy products and APIs are preserved. The individual-observation frontend described here was subsequently retired by [0041](0041-retire-preprocessed-viewer.md). No stored data is deleted. Large requested ranges can still exceed resource limits; the status identifies which limit was reached instead of presenting one generic error.

### Status Notes

Implemented locally; production rollout pending.

### References

- [Viewer Specifications](../references/specifications.md#sky-viewer).
- [Viewer Usage](../guides/development.md).
- [Implementation Plan](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/on-demand-spherex-plan.md#visitor-flow).
