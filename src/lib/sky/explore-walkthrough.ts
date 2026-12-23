import type { WalkthroughLesson } from "./walkthrough";

export const exploreLessons = [
  {
    id: "explore-look",
    name: "Look Around",
    steps: [
      {
        target: '[data-walkthrough="reset"]',
        title: "Move Around the Sky",
        text: "Drag to move. Scroll or pinch to zoom in, and more names appear. Press Whole Sky to see all of it at once.",
      },
    ],
    complete: ["reset"],
    unavailable: "Whole Sky is at the bottom-right. Close any open panel to see it.",
  },
  {
    id: "explore-search",
    name: "Find an Object",
    steps: [
      {
        target: '[data-walkthrough="object-search"]',
        include: "#sky-suggestions",
        title: "Search for Something",
        text: "Choose a place to start, or type a name like M31 and pick it from the list. The sky flies straight to it.",
      },
    ],
    complete: ["search"],
    unavailable: "Search the Sky is at the top-left, next to Menu.",
  },
  {
    id: "explore-library",
    name: "Browse the Library",
    steps: [
      {
        target: '[data-walkthrough="library"]',
        title: "Open Library",
        text: "Library lists well-known objects by type, with pictures.",
      },
      {
        target: '[data-walkthrough="library-objects"]',
        title: "Pick an Object",
        text: "Choose any picture to fly there and read about it.",
      },
    ],
    complete: ["library-select"],
    unavailable: "Library is in the bottom toolbar. Close any open panel to see it.",
  },
  {
    id: "explore-layers",
    name: "Show or Hide Labels",
    steps: [
      {
        target: '[data-walkthrough="layers"]',
        title: "Open Layers",
        text: "Layers controls the names and markers drawn on the sky.",
      },
      {
        target: '[data-walkthrough="map-labels"]',
        title: "Turn a Label On or Off",
        text: "Try Constellations and watch the star patterns appear or disappear.",
      },
    ],
    complete: ["labels-change"],
    unavailable: "Layers is in the bottom toolbar. Close any open panel to see it.",
  },
  {
    id: "explore-identify",
    name: "Identify Anything",
    steps: [
      {
        target: '[data-walkthrough="identify"]',
        title: "Turn On Identify",
        text: "This tool tells you what is at any spot you choose.",
      },
      {
        target: '[data-walkthrough="sky"]',
        ready: '[data-walkthrough="identify"][aria-pressed="true"]',
        title: "Click the Sky",
        text: "Click or tap any spot. You will see the nearest known object, if there is one.",
      },
    ],
    complete: ["identify-position"],
    unavailable: "Identify is the crosshair button at the top-right.",
  },
  {
    id: "explore-share",
    name: "Share Your View",
    steps: [
      {
        target: '[data-walkthrough="menu"]',
        title: "Open Menu",
        text: "Menu holds settings and sharing.",
      },
      {
        target: '[data-walkthrough="share"]',
        title: "Copy View Link",
        text: "Anyone who opens the link sees the same spot, zoom, and labels.",
      },
    ],
    complete: ["share"],
    unavailable: "Menu is at the top-left.",
  },
  {
    id: "explore-spherex",
    name: "Meet SPHEREx",
    steps: [
      {
        target: '[data-walkthrough="spherex-mode"]',
        title: "Switch to SPHEREx",
        text: "SPHEREx mode shows real infrared observations that you can compare over time.",
      },
    ],
    complete: ["switch-spherex"],
    unavailable: "The SPHEREx switch is at the top-right.",
  },
] as const satisfies readonly WalkthroughLesson[];
