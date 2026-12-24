# Design System

Skywander is a full-screen, dark map interface. The sky stays visible and navigable at all times, and controls float above it in compact panels.

## Stack

- **UI framework**: React 19 with TanStack Start, rendered by [`src/components/sky-viewer.tsx`](src/components/sky-viewer.tsx) around an Aladin Lite 3.8.2 map.
- **Components**: shadcn/ui in the `base-nova` style on Base UI primitives ([`components.json`](components.json)). Primitives in [`src/components/ui/`](src/components/ui/) are Button, Button Group, Dropdown Menu, Field, Label, Popover, Scroll Area, Separator, Skeleton, Slider, and Tooltip. Add new primitives with the shadcn CLI rather than writing them by hand.
- **Icons**: Lucide (`lucide-react`).
- **Styling**: Tailwind CSS 4 utilities with tokens in [`src/styles.css`](src/styles.css), plus `sky-` and `map-` classes in the same file for map overlays that need fixed geometry. `tw-animate-css` provides animations.
- **Font**: Geist Variable for both body and headings.

## Theme

The viewer root applies the `.dark` class, and portaled popovers, menus, and tooltips repeat it so they render dark. The light `:root` values are shadcn defaults and are not used by the viewer. The map background is `#030816`, including the area around the all-sky oval.

| Token                 | Dark Value                  | Use                                       |
| --------------------- | --------------------------- | ----------------------------------------- |
| `--background`        | `oklch(0.16 0.009 260)`     | Floating cards, guide, and mode switch.   |
| `--card`, `--popover` | `oklch(0.205 0.012 260)`    | Panels, object details, and dialogs.      |
| `--primary`           | `oklch(0.83 0.09 220)`      | Cyan accent for active modes and actions. |
| `--ring`              | `oklch(0.77 0.09 220)`      | Focus rings.                              |
| `--muted-foreground`  | `oklch(0.75 0.012 260)`     | Secondary text and icons.                 |
| `--destructive`       | `oklch(0.704 0.191 22.216)` | Errors and destructive actions.           |
| `--border`, `--input` | White at 10% and 15%        | Hairline borders and inputs.              |
| `--radius`            | `0.625rem`                  | Base radius; `sm` to `4xl` scale from it. |

Keep the restrained cyan accent for active modes and primary actions. Amber marks full quotas and warnings, and emerald marks success.

## Map Overlay Colors

- Requested region outline: `#fcd34d` (gold). Cached region footprints: `#6ee7b7`. SPHEREx valid-pixel borders: `#7dd3fc`.
- Candidate status colors live in `src/lib/atlas/candidates.ts`: eligible for review `#f472b6`, known object `#7dd3fc`, artifact suspect `#fbbf24`, and insufficient evidence `#a1a1aa`.
- Label category colors live in `src/lib/sky/labels.ts`. Search suggestions and object details repeat them as a dot beside the type.
- Map labels use medium-weight Geist with a soft-edged outline in the map background color, so they stay readable over bright nebulae. They sit beside their object, not on it.
- The sky comes first. `labelReach` in `src/lib/sky/labels.ts` sets how far out each name shows: a wide view names only the landmarks, and names fill in as the view closes in. `labelGoal` keeps a sparse view from going bare. Aim for about five names on the opening view and 20 on the whole sky.

## Layout

- The header holds Menu and search on the left and the Explore / SPHEREx switch with Identify Object and Grid on the right. There is no visible title or logo; the app title stays available to assistive technology.
- The bottom toolbar is Library → Layers in Free Exploration and Layers → Regions → Analysis in SPHEREx Analysis. Panels share the toolbar's left edge, use [`SkyPanel`](src/components/sky-panel.tsx), and scroll within the viewport.
- Object details sit at the right, constrained between the header and zoom controls. Whole Sky, or Reset View inside a region, and zoom stay at the bottom-right. The timeline is a compact vertical control at the left edge.
- The first view fills the screen with Orion's Belt and nebula. Nothing opens over it except one small card, which says what is on screen and offers the next step.
- Floating cards such as the viewing-region card, selection prompt, and getting-started guide sit 84px from the top with a 16px gutter. From 1200px, the viewing-region card moves right while a panel is open.
- At 640px and below, menu and search take the first row, the mode group takes the second, and object details move to the bottom above the toolbar, over at most half the screen. The map shrinks to the open half, so the object stays in view. The getting-started guide also sits at the bottom, and drops its pictures on short screens. Zoom controls give way to both.

## Component Rules

- Use 44px minimum touch targets on phones and touch screens. A rule in [`src/styles.css`](src/styles.css) extends the touch area of smaller buttons and tabs without changing their size. Toolbar labels are never smaller than 12px.
- Offer something to pick before asking for typing: the guide, the empty search field, and the Library all open with the same well-known objects, shown in color where there is a picture.
- Every screen offers a next step: the SPHEREx guide opens finished regions, and object details lead to what is nearby.
- Constellations are drawn as white stars and lines in the constellation label color, not photographed.
- An outside lookup names what it is looking for and can be canceled. A failure says what was not found and offers the next step.
- The router shows [`loading.tsx`](src/components/loading.tsx), [`error.tsx`](src/components/error.tsx), and [`not-found.tsx`](src/components/not-found.tsx) for pending, failed, and unknown pages, in the viewer's dark theme.
- Panel tabs show a 16px icon beside a 12px single-line label, and a spinner replaces the icon while that tool runs.
- Use the shared Skeleton for loading states, and announce loading without announcing decorative skeletons. Normal map loading never shows an error or retry action.
- Use the shadcn Scroll Area for scrollable panels, keep titles and close controls visible while scrolling, and prevent scroll chaining to the map.
- Keep labels and status messages short. Put scientific detail in expandable notes and keep validation and recovery near the action that caused them.
- Missing or quality-masked pixels stay transparent, over a labeled checkerboard where a cutout is shown.
- Honor reduced motion: stop skeleton and popover animations, remove transitions, start playback paused, and replace blink comparison with fade.
- Support keyboard access for every map action, including Enter for map selection, Escape to dismiss, and Shift+F10 for the position menu.
