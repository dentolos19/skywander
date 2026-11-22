# 0030. Selectable Map Projection

- Status: Accepted
- Date: 2026-11-03
- Supersedes: Fixed projection and reset behavior in [ADR 0028](0028-all-sky-default-view.md).

## Context

After requesting the entire sky at maximum zoom-out, the user asked to switch between the oval all-sky view and the original circular view. Aladin Lite already supports both projections on the persistent viewer.

## Decision

Expose Aitoff (`AIT`) and spherical (`SIN`) projections through the existing custom menu. Persist the selection in shared URLs and keep the all-sky default. Use each projection's supported maximum field of view for zoom and Reset.

The persistent Aladin instance can change projection without replacing imagery or application state. URL state keeps shared views reproducible.

### Alternatives Considered

Keeping only Aitoff cannot provide the requested circular view. Reverting entirely to SIN loses the requested whole-sky view. Aladin's native projection control offers more projections than requested and bypasses the app-owned controls chosen in [ADR 0009](0009-custom-celestial-object-exploration.md).

## Consequences

The circular view displays one hemisphere rather than the entire sky. The app must restore projection with camera state and respect its field-of-view limit. Legacy links default to Aitoff. This is implemented locally; production deployment is outside this task.

### References

- [Viewer behavior and acceptance](../references/specifications.md#sky-viewer).
- [Viewer controls](../guides/development.md).
- [Aladin projection API](https://cds-astro.github.io/aladin-lite/Aladin.html#setProjection).
