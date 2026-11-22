# 0041. Retire the Preprocessed Observation Viewer

- Status: Accepted
- Date: 2026-11-09
- Cleanup amendment: [0044](0044-retire-preprocessing-paths.md) retires the legacy APIs and operator commands retained by this decision. The on-demand Worker and committed request products remain supported.
- Supersedes: The individual-observation frontend compatibility path retained in [0039](0039-on-demand-only-viewer.md) and the frame-comparison viewer described in [0022](0022-moving-object-regions.md).

## Context

The user requested removing the remaining app features that rely on preprocessed SPHEREx imagery. Although the default atlas no longer loaded fixed products, explicit frame URLs still selected an older observation-pair viewer with fixed groups, frame selection, and blinking.

## Decision

Use AtlasMap (renamed `SkyViewer` on November 13, 2026) for every root-page visit. Ignore legacy frame-pair URL parameters before map validation and remove the retired viewer, its selection controls, server loader, and exclusive styles. Keep on-demand region loading, shared cached imagery, and timelines for those requested products.

### Alternatives Considered

Keeping the old viewer behind explicit links leaves a preprocessing-dependent app experience reachable. Removing stored products or scientific processing would exceed the requested frontend cleanup and would discard reusable data.

## Consequences

Old frame-pair links open the atlas rather than an individual-observation comparison. Existing camera, mode, and valid on-demand request parameters continue to work. Observation APIs, stored products, and explicit operator processing remain available, but the public app no longer offers fixed-group frame selection or blinking. No database or object-storage deletion is required.

### Status Notes

Implemented locally; production rollout pending.

### References

- [Viewer Specifications](../references/specifications.md#sky-viewer).
- [Viewer Usage](../guides/development.md).
- [Root Route](../../src/routes/index.tsx).
