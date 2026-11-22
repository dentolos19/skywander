# 0091. Optional Mode Walkthroughs

- Status: Superseded in part by 0108
- Date: 2026-11-15

## Context

The two Sky Viewer modes contain different workflows. Visitors need an optional first-visit invitation, simple end-to-end guidance, and replay actions in the getting-started cards and menu. A tour must remain usable without cached imagery or live archive availability.

## Decision

Use one app-owned React walkthrough with separate static content for Free Exploration and SPHEREx Analysis. Keep the active card nonmodal and its highlight pointer-transparent, so visitors use real controls while reading. Advance only on named completion events emitted by the real UI callbacks for the current instructed action. Preserve focus in the active control while advancing. Back, Skip This Step, Finish, and Escape remain available; absent controls receive fallback guidance. The cached-results action rejoins the viewing flow, while skipping it follows the new-analysis path. Starting another mode's tour explicitly switches modes; ordinary mode changes end the current tour.

Store only an acknowledged-invitation marker under the versioned browser-local key `tekong.walkthrough.v1`. Read it after map initialization, tolerate blocked storage, and retain manual replay independently of the marker. Do not put tour progress into shared URLs, send analytics, or add server persistence. Never automatically submit, cancel, refresh, or wake scientific work.

### Alternatives Considered

A static help page cannot identify the current controls. A third-party tour library adds a dependency for behavior covered by the existing React and Radix components. Modal step-by-step dialogs would block the map and controls the visitor needs to try. Automatically driving panels or processing would change application state without the visitor choosing those actions.

## Consequences

Stable `data-walkthrough` targets become an internal UI contract. Guidance can remain visible through missing data, provider errors, and long jobs without pretending the work completed. Clearing browser storage permits another invitation, and blocked storage can cause it to return on a later visit. No API, database, worker, or scientific processing change is required.

### Status Notes

Superseded by [0108](0108-adaptive-guided-walkthroughs.md) for walkthrough format. The invitation, real-control, target, event, and no-automatic-work rules remain.

### References

- [Sky Viewer Specification](../references/specifications.md#sky-viewer).
- [Custom Exploration Controls](0009-custom-celestial-object-exploration.md).
- [Walkthrough UI](../../src/components/sky-walkthrough.tsx).
