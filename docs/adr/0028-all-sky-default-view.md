# 0028: All-Sky Default View

Status: Accepted. The fixed projection and reset behavior are superseded by [ADR 0030](0030-selectable-map-projection.md); the all-sky default remains.
Date: 2026-11-03.
Supersedes: None.

## Context

The user requested the sky viewer open at maximum zoom-out, showing the entire sky. The existing SIN projection shows only a hemisphere, and the camera and shared URL limits stop at 180°.

## Decision

Use Aladin Lite's Aitoff projection and extend the camera URL range to 360°. Make the initial and reset camera use the maximum field of view. Keep explicit shared camera values authoritative.

## Alternatives considered

Increasing only the initial zoom to the previous 180° limit would still omit half the sky with SIN. Aitoff provides an all-sky view through the existing dependency and navigation controls.

## Consequences

The entire reference sky is visible at maximum zoom-out, with projection distortion away from the center. Existing camera URLs remain valid but render through Aitoff. This does not expand SPHEREx observation coverage. The change is implemented locally; deployment is outside this task.

## References

- [Viewer behavior and acceptance](../specs.md#atlas-viewer).
- [Viewer controls](../development.md#viewer-controls).
- [Persistent sky map](0008-weekly-sky-map.md).
- [Aladin Lite all-sky example](https://cds-astro.github.io/aladin-lite/).
