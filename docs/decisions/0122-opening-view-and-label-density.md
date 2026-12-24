# 0122. Open in Orion and Show Names by Zoom

- Status: Accepted
- Date: 2026-12-23
- Amendment: [ADR 0123](0123-next-steps-and-overlay-limit.md) lets sparse views show the next names early.
- Supersedes: The default view in [ADR 0028](0028-all-sky-default-view.md), the first-visit invitation in [ADR 0108](0108-adaptive-guided-walkthroughs.md), and the "first answer wins" rule for unknown names in [ADR 0121](0121-color-previews-and-second-name-lookup.md).

## Context

The first screen showed the whole sky as an oval in empty space, with about 200 overlapping names. A dialog and then a card covered it. Visitors met clutter before they saw any sky, and the way back to the whole sky was an unlabeled Reset icon.

## Decision

- **Opening View**: A visit without a position opens on Orion's Belt with the Orion Nebula below it, filling the screen. `openingCamera` chooses the field of view and center from the window size, so both stay clear of the controls and the getting-started card on phones and wide screens. A position in the address always wins. A link with only part of a position keeps the whole-sky values it always had for the rest.
- **Clean Address**: The route strips default search values, so `/` answers directly instead of redirecting to a long address that fixed the camera before the browser could choose it.
- **Names by Zoom**: `labelReach` gives every name the widest view it appears in, in degrees across 1,000 pixels, so a phone and a desktop show the same names at the same closeness. Landmarks show in every view, bright stars before faint ones, and well-known deep-sky objects before bare catalog numbers. Close-up views show every name. The layout applies this through Aladin Lite's catalog `filter`, keeps more space between names in wide views, and leaves out names a control would cut off. Constellation lines are two Aladin overlays, so wide views draw only the major figures.
- **One Greeting**: The invitation dialog is gone. A small card explains what is on screen, offers three places, the walkthrough, and the whole sky. Closing it is remembered for each mode.
- **Whole Sky**: The Reset button is labeled Whole Sky outside a region. Inside one it is still Reset View and frames the region.
- **Region Estimate Limit**: `GET /api/sky/region-estimate` checks the `THROTTLE` binding before it searches IRSA. Saved regions and refused input are not counted.
- **Unknown Names**: A name is unknown only once neither lookup service finds it.

### Alternatives Considered

- **An animated flight from the whole sky into Orion.** It delays the first look, downloads tiles nobody asked to see, and must be skipped for reduced motion.
- **A random or seasonal opening view.** Each place needs its own framing and introduction, and visitors could not describe what they saw to each other.
- **Aladin's own label settings.** Version 3.8.2 has no priority, collision, or zoom rule for labels. Its `filter` option is the supported way to choose them.
- **Hiding names with CSS.** Names are drawn on a canvas, and their click targets would remain.

## Consequences

- The first view loads about 20 more small image tiles on a desktop and eight more on a phone. They load after the first paint.
- The framing constants in `openingCamera` depend on the height of the card in `src/styles.css`. A test checks both on nine screen sizes.
- A typed name that one service does not know can take up to 15 seconds when the other does not answer.
