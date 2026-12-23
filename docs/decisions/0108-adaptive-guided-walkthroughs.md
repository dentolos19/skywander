# 0108. Adaptive Guided Walkthroughs

- Status: Accepted
- Date: 2026-11-18
- Amendment: The first-visit invitation is superseded by [ADR 0122](0122-opening-view-and-label-density.md).
- Supersedes: [0091](0091-optional-mode-walkthroughs.md) for walkthrough format. Its optional first-visit invitation and `tekong.walkthrough.v1` marker, real-control interaction, stable `data-walkthrough` targets, named completion events, and no-automatic-scientific-work rule remain.

## Context

ADR 0091 chose linear step tours: 12 steps for Free Exploration and 20 for SPHEREx Analysis. Each step advanced only after its instructed action. Review on November 18, 2026 found several problems. Steps mixed instructions with long scientific caveats. Two different skip buttons were confusing. The step card sat in the screen corner opposite its target, far from the highlighted control. The fixed order broke whenever a visitor opened or closed a panel out of sequence.

A Getting Started checklist was tried next in the same task. Visitors found that it listed tasks without showing them what to do or how the app works. The user asked for a guide that interactively leads visitors, follows what they do, and stays simple enough to learn from.

## Decision

Use short lessons, at most seven per mode, each with one to four steps. A lesson completes when the visitor performs one of its named real UI actions. Within a lesson, the guide picks the step that matches the screen: the furthest step whose control is visible. A step can require another selector, such as Identify being pressed, or yield while one is visible, such as a panel that must close first. Opening a panel therefore moves the guide forward, and closing it moves the guide back to the step that opens it, without the visitor pressing Next.

One nonmodal card holds the instruction. It sits beside the highlighted control, above or below it when there is room and otherwise to its side, and falls back to a corner for very large targets. Each step is one or two plain sentences. When no step's control is visible, such as when imagery is missing, the card explains why and offers Skip. A single Skip moves to the next lesson, and ✕ ends the guide. Completing a lesson shows a short confirmation. Finishing Free Exploration offers the SPHEREx guide; finishing SPHEREx offers Free Exploration. An open guide follows ordinary mode switches. Scientific caveats stay in the panels' expandable notes.

### Alternatives Considered

Fixing the linear tours (anchored card, merged controls, shorter text) kept the forced order that broke when visitors moved ahead or back. The Getting Started checklist let visitors work in any order but did not teach them how to use the controls. A coach-mark tour with Next buttons would explain controls without confirming that visitors can use them. One-time contextual tips give no overview.

## Consequences

Visitors learn by doing, with the instruction attached to the control they need, and the guide recovers when they wander. The guide covers essentials only. It no longer explains quotas, cache reuse, catalog sampling, or recovery details, so those explanations must stay accurate in the panels, Menu, and About. Step resolution depends on `data-walkthrough` targets appearing and disappearing with their panels, which makes those attributes a stricter internal UI contract. A mutation observer re-measures the screen while the guide is open. No storage beyond the invitation marker, server state, URL state, or telemetry is added.

### Status Notes

Implemented locally; rollout pending.

### References

- [Guided Walkthroughs specification](../references/specifications.md#guided-walkthroughs).
- [Superseded step tours](0091-optional-mode-walkthroughs.md).
- [Guide UI](../../src/components/sky-walkthrough.tsx), [Free Exploration lessons](../../src/lib/sky/explore-walkthrough.ts), [SPHEREx lessons](../../src/lib/sky/spherex-walkthrough.ts), [step resolution](../../src/lib/sky/walkthrough.ts).
