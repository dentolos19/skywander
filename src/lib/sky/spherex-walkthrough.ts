import type { WalkthroughLesson } from "./walkthrough";

const analysisOpener = {
  target: '[data-walkthrough="analysis"]',
  title: "Open Analysis",
  text: "Analysis holds the tools for studying your region.",
};

export const spherexLessons = [
  {
    id: "spherex-region",
    name: "Open a Region",
    steps: [
      {
        target: '[data-walkthrough="regions"]',
        title: "Open Regions",
        text: "A region is a patch of sky with SPHEREx images. Everything starts here.",
      },
      {
        target: '[data-walkthrough="regions-list"]',
        unless: '[data-walkthrough="region-run"]',
        title: "See All Regions",
        text: "Regions that are already prepared open instantly. If the list is empty, choose New Region instead.",
      },
      {
        target: '[data-walkthrough="cached-region"]',
        title: "Open a Cached Region",
        text: "Choose one marked Cached to view it right away. Nothing new is processed.",
      },
      {
        target: '[data-walkthrough="region-run"]',
        include: '[data-walkthrough="region-targets"]',
        title: "Load Your Own Region",
        text: "Pick a target, wavelengths, and dates, then press Load Region. This starts processing, so only do it if you want to.",
      },
    ],
    complete: ["cached-region-open", "region-submitted"],
    unavailable: "Regions is in the bottom toolbar. Close any open panel to see it.",
  },
  {
    id: "spherex-timeline",
    name: "Step Through Time",
    steps: [
      {
        target: '[data-walkthrough="regions-close"]',
        title: "Close Regions",
        text: "Close the panel to see your region on the sky.",
      },
      {
        target: '[data-walkthrough="timeline"]',
        unless: '[data-walkthrough="regions-close"]',
        title: "Pick a Date",
        text: "Each number is an observation day. Choose one to see the sky as of that date.",
      },
    ],
    complete: ["timeline-selected"],
    unavailable:
      "The timeline appears once your region has images. If it is still processing, wait or skip this lesson.",
  },
  {
    id: "spherex-compare",
    name: "Compare Dates",
    steps: [
      analysisOpener,
      {
        target: '[data-walkthrough="analysis-view"]',
        title: "Choose Compare Images",
        text: "Blink or fade between two dates to spot anything that changed.",
      },
    ],
    complete: ["view-open"],
    unavailable: "Analysis is in the bottom toolbar. Close any open panel to see it.",
  },
  {
    id: "spherex-brightness",
    name: "Measure Brightness",
    steps: [
      analysisOpener,
      {
        target: '[data-walkthrough="analysis-spectrum"]',
        title: "Choose Brightness",
        text: "Plot how bright the region center is across infrared wavelengths.",
      },
    ],
    complete: ["spectrum-open"],
    unavailable: "Analysis is in the bottom toolbar. Close any open panel to see it.",
  },
  {
    id: "spherex-candidates",
    name: "Look for Moving Objects",
    steps: [
      analysisOpener,
      {
        target: '[data-walkthrough="analysis-candidates"]',
        title: "Choose Motion Candidates",
        text: "See possible moving objects. These are leads to check, not confirmed discoveries.",
      },
    ],
    complete: ["candidates-open"],
    unavailable: "Analysis is in the bottom toolbar. Close any open panel to see it.",
  },
  {
    id: "spherex-share",
    name: "Share Your Region",
    steps: [
      {
        target: '[data-walkthrough="analysis-close"]',
        title: "Close Analysis",
        text: "Close the panel to get back to the region card.",
      },
      {
        target: '[data-walkthrough="share"]',
        unless: '[data-walkthrough="analysis-close"]',
        title: "Share This Region",
        text: "Copy a link that opens this region and date for anyone.",
      },
    ],
    complete: ["view-shared"],
    unavailable: "Share is on the region card once a region is open.",
  },
] as const satisfies readonly WalkthroughLesson[];
