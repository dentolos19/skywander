import type { WalkthroughStep } from "./walkthrough";

export const exploreSteps = [
  {
    id: "explore-reset",
    title: "Start With the Whole Sky",
    description:
      "Choose Reset view to start at the widest view for your projection. These are archived DSS reference images, not a live telescope view. Dragging or swiping moves the sky; scrolling or pinching zooms. The focused sky also supports arrow keys and + or -.",
    target: '[data-walkthrough="reset"]',
    action: "reset",
  },
  {
    id: "explore-search",
    title: "Find Andromeda",
    description:
      "Choose the Andromeda Galaxy (M31) suggestion in Search the Sky. Typing M31 narrows the list. Selecting a suggestion moves to the object and opens its details; the arrow keys and Enter also work.",
    target: '[data-walkthrough="object-search"]',
    action: "search",
  },
  {
    id: "explore-library",
    title: "Open the Library",
    description:
      "The object's details include catalog facts and any available description and photos. Gallery arrows and source links help you explore them. Open Library for another way to find known objects.",
    target: '[data-walkthrough="library"]',
    action: "library-open",
  },
  {
    id: "explore-category",
    title: "Choose a Category",
    description:
      "Choose a different Library category, such as Galaxies or Star Clusters. The list and object count change to match. All brings every category together, and the search works within your selected category.",
    target: '[data-walkthrough="library-category"]',
    action: "library-category",
  },
  {
    id: "explore-library-object",
    title: "Visit an Object",
    description:
      "Choose any object picture in Library to visit its sky position and open its details. Each picture previews a reference sky field, not a SPHEREx observation. More objects appear as you scroll, with Load More Objects available too.",
    target: '[data-walkthrough="library-objects"]',
    action: "library-select",
  },
  {
    id: "explore-layers",
    title: "Open Layers",
    description:
      "Open Layers to see the labels and catalog markers available on the sky. These controls change reference information on the map; they do not start a SPHEREx analysis.",
    target: '[data-walkthrough="layers"]',
    action: "layers-open",
  },
  {
    id: "explore-labels",
    title: "Change a Label Layer",
    description:
      "Toggle one Map Labels category. Constellations controls names and connecting lines. Other Telescopes offers Gaia and WISE reference markers. Searches are bounded; zoom in if only part of the catalog is shown. Gaia can use a partner mirror. If a catalog fails, wait a minute, then toggle it off and on in Layers. Sky imagery remains available. An unavailable status is not an empty sky.",
    target: '[data-walkthrough="map-labels"]',
    action: "labels-change",
  },
  {
    id: "explore-projection",
    title: "Change the Shape of the Sky",
    description:
      "Choose the other Projection in Menu. All-Sky (Oval) can show the whole sky; Spherical (Circle) shows one hemisphere at a time. The sky center stays the same when you switch.",
    target: '[data-walkthrough="menu"]',
    action: "projection-change",
  },
  {
    id: "explore-identify",
    title: "Turn On Identification",
    description:
      "Choose Identify Object to turn on the position lookup tool. It checks nearby known objects rather than recognizing everything visible in an image. Escape cancels the tool.",
    target: '[data-walkthrough="identify"]',
    action: "identify-open",
  },
  {
    id: "explore-identify-position",
    title: "Pick a Sky Position",
    description:
      "Click or tap a point on the sky to identify it. Enter checks the center when the sky has focus. A lookup can return details, no match, or an unavailable-service message; none of these confirms a new discovery.",
    target: '[data-walkthrough="sky"]',
    action: "identify-position",
  },
  {
    id: "explore-share",
    title: "Share Your View",
    description:
      "Open Menu and choose Copy View Link, directly above About Space Tekong, to copy this sky view. Processing Quotas in this menu shows shared and connection usage; Refresh Quotas updates it. Cached imagery does not use processing quota. The link preserves the center, zoom, mode, projection, labels, and telescope overlays. Open panels, Library filters, and selected known-object details are not saved in the link.",
    target: '[data-walkthrough="menu"]',
    action: "share",
  },
  {
    id: "explore-spherex",
    title: "Continue With SPHEREx",
    description:
      "Choose SPHEREx to finish this tour in SPHEREx Analysis. Its walkthrough explains region loading and separate, explicitly requested candidate searches with position and wavelength checks. Candidates remain unconfirmed; scores are not probabilities. Free Exploration does not start processing jobs, and reference sky coverage does not mean SPHEREx imagery is available everywhere. The next tour offers skips when inputs are unavailable.",
    target: '[data-walkthrough="spherex-mode"]',
    action: "switch-spherex",
  },
] as const satisfies readonly WalkthroughStep[];
