import type { WalkthroughStep } from "./walkthrough";

export const spherexSteps = [
  {
    id: "spherex-open-analysis",
    title: "Open Analysis",
    description:
      "Open Analysis in the bottom-left toolbar. It brings together observation requests, shared regions, and spectral tools. This walkthrough never starts processing for you.",
    target: '[data-walkthrough="analysis"]',
    action: "analysis-open",
  },
  {
    id: "spherex-regions",
    title: "Open Shared Regions",
    description:
      "Select the Regions tab. It lists processing, cached, and unsuccessful requests. Open entries show their settings, progress, and results. Requests are shared: canceling one stops processing for everyone.",
    target: '[data-walkthrough="analysis-regions"]',
    action: "regions-tab",
  },
  {
    id: "spherex-cached",
    title: "Choose a Cached Region",
    description:
      "Select one Cached region to open its existing imagery without starting a job. This takes the quick path to the viewing tools. If nothing is cached, or you prefer to request a new field, use Skip This Step to continue with the Analysis form.",
    target: '[data-walkthrough="cached-region"]',
    action: "cached-region-open",
    next: "spherex-close-analysis",
  },
  {
    id: "spherex-analysis-tab",
    title: "Open the Analysis Form",
    description:
      "Select the Analysis tab. You will choose a sky field and observations before deciding whether to run a job. Opening the form does not start processing.",
    target: '[data-walkthrough="analysis-tab"]',
    action: "analysis-tab",
  },
  {
    id: "spherex-target",
    title: "Choose a Suggested Target",
    description:
      "Choose one of the five suggested targets to fill a starting region. You can also resolve a name or coordinates, use the current view, or pick a point on the map. These are surrounding fields, not guaranteed detections of the named objects. Region widths run from 0.05° to 1°.",
    target: '[data-walkthrough="analysis-targets"]',
    action: "region-selected",
  },
  {
    id: "spherex-wavelength",
    title: "Choose a Wavelength Range",
    description:
      "Choose a Wavelength Range from the list. Broader ranges can fill more of the field but mix infrared colors and may take longer to process. The app checks possible observation dates for your selected field and range.",
    target: '[data-walkthrough="analysis-wavelength"]',
    action: "wavelength-selected",
  },
  {
    id: "spherex-dates",
    title: "Choose an Available Date",
    description:
      "Select an available From or Through date, keeping the interval within 31 days. Listed dates are possible coverage, not guaranteed usable pixels. If only one date is offered, keep it and use Skip This Step. If dates cannot be checked, try Retry Availability or open a cached region instead.",
    target: '[data-walkthrough="analysis-dates"]',
    action: "dates-selected",
  },
  {
    id: "spherex-run",
    title: "Run Only When You Want To",
    description:
      "Press Run Analysis only if you want to submit these settings. A matching result is reused; new work can take several minutes and continues in the background. Skip This Step continues the walkthrough without starting work. If the button is unavailable, change the observations or use a cached region.",
    target: '[data-walkthrough="analysis-run"]',
    action: "analysis-submitted",
  },
  {
    id: "spherex-close-analysis",
    title: "Return to the Sky",
    description:
      "Close Analysis using its close button. A running job continues after the panel closes; reopen Regions later to follow its progress. If no imagery is ready yet, you can skip the upcoming viewing tools while it processes.",
    target: '[data-walkthrough="analysis-close"]',
    action: "analysis-closed",
  },
  {
    id: "spherex-timeline",
    title: "Select a Timeline Date",
    description:
      "Select an available date dot on the timeline. Each pixel keeps its newest usable observation up to that date, so these views are not independent photographs. Uncovered pixels show the reference sky. If there is no published imagery yet, use Skip This Step while the job finishes.",
    target: '[data-walkthrough="timeline"]',
    action: "timeline-selected",
  },
  {
    id: "spherex-view",
    title: "Open View Tools",
    description:
      "Open View to find blink, fade, and two-color comparisons for compatible dates. Different wavelengths or missing overlap can imitate changes. The control appears when region imagery is ready; skip this step if it is unavailable.",
    target: '[data-walkthrough="view"]',
    action: "view-open",
  },
  {
    id: "spherex-exposures",
    title: "Open Individual Exposures",
    description:
      "Choose View Individual Exposures. These are individual observation previews, unlike the cumulative timeline. Their Add and Difference controls compare display pixels, not calibrated brightness measurements. Some generations have no exposure previews; you can skip this tool when unavailable.",
    target: '[data-walkthrough="exposures"]',
    action: "exposures-open",
  },
  {
    id: "spherex-spectrum",
    title: "Open Spectrum",
    description:
      "Open Spectrum. You can later choose a sky position and dates, then explicitly press Plot Spectrum to request measurements. Opening the panel does not request them. Brightness Over Time groups similar wavelengths; missing or flagged measurements are not a guaranteed simultaneous 102-channel spectrum or proof of variability.",
    target: '[data-walkthrough="spectrum"]',
    action: "spectrum-open",
  },
  {
    id: "spherex-reopen-analysis",
    title: "Return to Analysis",
    description:
      "Open Analysis again to find the spectral product tools. You can explore these controls without submitting another job.",
    target: '[data-walkthrough="analysis"]',
    action: "analysis-open",
  },
  {
    id: "spherex-products",
    title: "Open Spectral Tools",
    description:
      "Select Spectral Tools. It offers on-demand DR1 cubes with 102 channel slots, including two blank channels, and RGB from a ready cube. The cube combines many dates. Calibrated Exposure Difference checks one exposure per period in a 0.05°–0.1° field; unsuitable pairs are rejected. Inspect masks, uncertainty, and warnings before interpreting a change. Each job requires your explicit request.",
    target: '[data-walkthrough="analysis-products"]',
    action: "products-tab",
  },
  {
    id: "spherex-candidates",
    title: "Open Candidates",
    description:
      "Open Candidates to inspect possible changes and their evidence. A candidate is not a confirmed detection. Searching can continue after imagery appears, and an empty or unfinished search does not prove that nothing changed. Skip this step if no ready region makes the control available.",
    target: '[data-walkthrough="candidates"]',
    action: "candidates-open",
  },
  {
    id: "spherex-share",
    title: "Copy Your View Link",
    description:
      "Press Copy View Link to copy the current sky position and loaded result. Links do not save open panels or unfinished form entries. You can also copy the page address from your browser later.",
    target: '[data-walkthrough="share"]',
    action: "view-shared",
  },
  {
    id: "spherex-exit",
    title: "Leave the Focused View",
    description:
      "Click Escape or Close on the viewing label to leave the current region or spectral product. Panning stays within the outlined region. Leaving a focused region lets you zoom out to the wide sky again; it does not cancel background jobs. If there is no viewing label, use Skip This Step to finish.",
    target: '[data-walkthrough="region-exit"]',
    action: "region-exit",
  },
] as const satisfies readonly WalkthroughStep[];
