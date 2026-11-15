import type { WalkthroughStep } from "./walkthrough";

export const spherexSteps = [
  {
    id: "spherex-open-regions",
    title: "Open Regions",
    description:
      "Open Regions to load observations or browse shared results. Its heading and subtitle follow the active tab. This walkthrough never starts processing for you.",
    target: '[data-walkthrough="regions"]',
    action: "regions-open",
  },
  {
    id: "spherex-regions",
    title: "Open Shared Regions",
    description:
      "Choose All Regions for active, cached, and unsuccessful requests. Any visitor can cancel shared work; canceling one stops processing for everyone.",
    target: '[data-walkthrough="regions-list"]',
    action: "regions-tab",
  },
  {
    id: "spherex-cached",
    title: "Choose a Cached Region",
    description:
      "Open a Cached region without starting a job. If nothing is cached, use Skip This Step to choose a new field.",
    target: '[data-walkthrough="cached-region"]',
    action: "cached-region-open",
    next: "spherex-close-regions",
  },
  {
    id: "spherex-region-new",
    title: "Choose a New Region",
    description: "Select New Region. Opening this form does not start processing.",
    target: '[data-walkthrough="regions-new"]',
    action: "region-new",
  },
  {
    id: "spherex-target",
    title: "Choose a Target",
    description:
      "Choose a suggested target, resolve a name, or pick on the map. Escape a focused region first to navigate beyond its border. These are reference positions for surrounding fields, not guaranteed detections.",
    target: '[data-walkthrough="region-targets"]',
    action: "region-selected",
  },
  {
    id: "spherex-wavelength",
    title: "Choose Wavelengths",
    description: "Choose a wavelength range. Wider ranges can fill more pixels but mix wavelengths.",
    target: '[data-walkthrough="region-wavelength"]',
    action: "wavelength-selected",
  },
  {
    id: "spherex-dates",
    title: "Choose Available Dates",
    description:
      "Select From or Through within 31 days. Dates indicate possible coverage, not usable pixels. If only one date is offered, skip this step. Use Retry Availability or a cached region if lookup fails.",
    target: '[data-walkthrough="region-dates"]',
    action: "dates-selected",
  },
  {
    id: "spherex-run",
    title: "Load When You Are Ready",
    description:
      "Press Load Region only if you want to submit these settings. New work continues in the background. Skip This Step continues without starting work. If loading is unavailable, try other observations or a cached result.",
    target: '[data-walkthrough="region-run"]',
    action: "region-submitted",
  },
  {
    id: "spherex-close-regions",
    title: "Return to the Sky",
    description:
      "Close Regions. Reopen it to follow progress; background work continues. If no imagery is ready, skip the viewing steps.",
    target: '[data-walkthrough="regions-close"]',
    action: "regions-closed",
  },
  {
    id: "spherex-timeline",
    title: "Choose a Timeline Date",
    description:
      "Select a date dot or step with the playback controls. Each pixel keeps its newest usable observation through that date; these are not independent photographs. If there is no published imagery yet, skip this step.",
    target: '[data-walkthrough="timeline"]',
    action: "timeline-selected",
  },
  {
    id: "spherex-open-analysis",
    title: "Open Analysis",
    description:
      "Open Analysis for View, Spectrum, Candidates, and Spectral Tools. The heading explains the active tab; the region summary shows its observation context.",
    target: '[data-walkthrough="analysis"]',
    action: "analysis-open",
  },
  {
    id: "spherex-view",
    title: "Compare Dates",
    description:
      "Choose View for blink, fade, two-color comparisons, and image adjustments. Coverage and wavelength differences can imitate changes. Skip if region imagery is unavailable.",
    target: '[data-walkthrough="analysis-view"]',
    action: "view-open",
  },
  {
    id: "spherex-exposures",
    title: "View Individual Exposures",
    description:
      "Open Individual Exposures for separate observations. Add and Difference here compare display pixels, not calibrated measurements. Skip if exposure previews are unavailable.",
    target: '[data-walkthrough="exposures"]',
    action: "exposures-open",
  },
  {
    id: "spherex-spectrum",
    title: "Measure a Spectrum",
    description:
      "Close the exposure viewer, then choose Spectrum. It starts at the selected region center and dates. Plot Spectrum explicitly requests exploratory measurements; opening the tab does not. Available bands and dates vary. Skip if no region is selected.",
    target: '[data-walkthrough="analysis-spectrum"]',
    action: "spectrum-open",
  },
  {
    id: "spherex-products",
    title: "Open Spectral Tools",
    description:
      "Choose Spectral Tools for on-demand DR1 cubes, RGB, and calibrated exposure differences. Cubes mix dates and include two blank channels. Differences need a 0.05°–0.1° field; unsuitable pairs are rejected. Each job needs your explicit request.",
    target: '[data-walkthrough="analysis-products"]',
    action: "products-tab",
  },
  {
    id: "spherex-candidates",
    title: "Inspect Candidates",
    description:
      "Choose Candidates for possible changes in this region. A candidate is not a confirmed detection. Incomplete or empty searches do not prove nothing changed. Skip if no results are ready.",
    target: '[data-walkthrough="analysis-candidates"]',
    action: "candidates-open",
  },
  {
    id: "spherex-close-tools",
    title: "Return to the Timeline",
    description: "Close Analysis to reach the timeline's playback, Escape, and Share controls.",
    target: '[data-walkthrough="analysis-close"]',
    action: "analysis-closed",
  },
  {
    id: "spherex-share",
    title: "Copy Your View Link",
    description:
      "Choose Share to the right of playback. Links do not save open panels, unfinished settings, or spectrum results. If copying fails, select the displayed link or skip this step.",
    target: '[data-walkthrough="share"]',
    action: "view-shared",
  },
  {
    id: "spherex-exit",
    title: "Leave the Region",
    description:
      "Choose Escape to the left of playback to leave the region or spectral product. Panning stays within the outlined region. Region exit restores wide-sky navigation and does not cancel background jobs. Skip if no region or product is selected.",
    target: '[data-walkthrough="region-exit"]',
    action: "region-exit",
  },
] as const satisfies readonly WalkthroughStep[];
