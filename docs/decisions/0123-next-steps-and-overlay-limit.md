# 0123. Offer a Next Step Everywhere and Limit Overlay Searches

- Status: Accepted
- Date: 2026-12-24
- Supersedes: The label rule in [ADR 0122](0122-opening-view-and-label-density.md) that a name never shows before its own zoom, and the placement of quotas in both modes from [ADR 0104](0104-shared-processing-quota-visibility.md).

## Context

A review of the app on desktop and phone found places where visitors had nothing to do next. SPHEREx mode opened with only a walkthrough button, although finished regions could open at once. Object details ended in outside links. A view of the Virgo cluster 12° wide showed no names at all, because every galaxy in it waited for a closer zoom. `GET /api/sky/overlay` searched ESA and IRSA for any number of positions per visitor.

## Decision

- **Ready Regions**: The SPHEREx greeting lists up to three finished regions, named targets first, and opens one with a single press. It never starts processing.
- **Nearby in the Sky**: Object details offer the three closest deep-sky objects at least 1° away and 1° apart. They are left out inside a region or spectral product, where the view cannot leave.
- **Names Fill In**: When a view has fewer names than `labelGoal` (three on a phone, five on a 1440 × 900 desktop), `labelLayout` adds the next names early, with wide spacing. A name never appears in a view more than six times wider than its own reach.
- **Quotas**: Menu shows Processing Quotas only in SPHEREx Analysis, the only mode that uses them.
- **Overlay Limit**: The overlay route checks the existing `THROTTLE` binding after an edge-cache miss. Gaia and WISE have separate counts of 20 per minute, because one map move refreshes both.

### Alternatives Considered

- **Raising every reach value.** Crowded fields such as Sagittarius would fill up to help empty ones.
- **A separate, larger rate limit for overlays.** It needs a new binding. The map already waits 0.8 seconds after a move, and answers are cached for a day.

## Consequences

- In a sparse view, names can change while panning, because the closest candidates change.
- A visitor who moves the map more than 20 times in a minute with a catalog on is asked to wait. Sources already drawn stay on the map.
