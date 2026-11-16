import type { WalkthroughStep } from "./walkthrough";

export const spherexSteps = [
  {
    id: "spherex-open-regions",
    title: "Open Regions",
    description:
      "Open Regions to load observations or browse shared results. Menu → Processing Quotas shows shared and connection usage and reset times; Refresh Quotas updates it. The Regions heading follows the active tab. This walkthrough never starts processing for you.",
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
      "Choose a suggested target, resolve a name, or pick on the map. Choosing a different field automatically exits the previous region’s bounds. These are reference positions for surrounding fields, not guaranteed detections.",
    target: '[data-walkthrough="region-targets"]',
    action: "region-selected",
  },
  {
    id: "spherex-wavelength",
    title: "Choose Wavelengths",
    description:
      "The broad wavelength default can fill more pixels and supply more exposures for candidate searches, but mixes wavelengths. You can choose a narrower range.",
    target: '[data-walkthrough="region-wavelength"]',
    action: "wavelength-selected",
  },
  {
    id: "spherex-dates",
    title: "Choose Available Dates",
    description:
      "Select From or Through within 31 days. Defaults favor multiple archive matches across dates; usable exposures may be fewer. The example fields get verified metadata first while the full index builds. This is partial coverage, not a detection. If only one date is available, skip this step. If dates are unavailable, use Retry Availability after a minute or skip this step.",
    target: '[data-walkthrough="region-dates"]',
    action: "dates-selected",
  },
  {
    id: "spherex-run",
    title: "Load When You Are Ready",
    description:
      "Press Load Region only if you want to submit these settings. An exact current-version match becomes Open Cached Region: select it without quota, even if availability fails. Otherwise work runs in the background; busy containers retry for up to 15 minutes. Keep the saved request in Regions. Skip This Step continues without starting work. If unavailable, try other observations or cached imagery.",
    target: '[data-walkthrough="region-run"]',
    action: "region-submitted",
  },
  {
    id: "spherex-close-regions",
    title: "Return to the Sky",
    description:
      "Close Regions. Reopen it for the summary, imagery, and candidate details; background work continues. Card icons cancel active work or retry failed work. Canceling affects everyone. If no imagery is ready, skip the viewing steps.",
    target: '[data-walkthrough="regions-close"]',
    action: "regions-closed",
  },
  {
    id: "spherex-timeline",
    title: "Choose a Timeline Date",
    description:
      "Choose a day number in the vertical timeline at the left, or use its up and down arrows. Hover or focus a number for the full UTC date. The highlighted number is currently selected. Each pixel keeps its newest usable observation through that date; these are not independent photographs. If there is no published imagery yet, skip this step.",
    target: '[data-walkthrough="timeline"]',
    action: "timeline-selected",
  },
  {
    id: "spherex-open-analysis",
    title: "Open Analysis",
    description:
      "Open Analysis for Compare Images, Brightness, Motion Candidates, and Spectral Imaging. The heading explains the active tab; once a region is loaded, the region summary shows its observation context. Without one, each tool offers Choose Region. A spinner on a tab and Analysis means a tool is running, even with the panel closed.",
    target: '[data-walkthrough="analysis"]',
    action: "analysis-open",
  },
  {
    id: "spherex-view",
    title: "Compare Dates",
    description:
      "Choose Compare Images for blink, fade, two-color comparisons, and image adjustments. Dates share a display range covering the result's exposures. Coverage and wavelength differences can imitate changes. Layers offers bounded Gaia/WISE reference catalogs; zoom in for more sources. Gaia can use a partner mirror. If a catalog fails, wait a minute, then toggle it off and on in Layers; imagery remains usable. Skip if imagery is unavailable.",
    target: '[data-walkthrough="analysis-view"]',
    action: "view-open",
  },
  {
    id: "spherex-exposures",
    title: "View Individual Exposures",
    description:
      "Open Individual Exposures for separate observations. Add and Difference here compare display pixels, not calibrated measurements. Skip This Step continues when exposure images are unavailable, including after a data reset.",
    target: '[data-walkthrough="exposures"]',
    action: "exposures-open",
  },
  {
    id: "spherex-spectrum",
    title: "Measure Brightness",
    description:
      "Close the exposure viewer, then choose Brightness. It uses the selected region center; panning does not change the position. Change selects another region. Choose 1–125 UTC days and press Plot Spectrum to request measurements. If busy or restarting, wait a minute and press Plot again; if it times out, try fewer dates. Available bands and dates vary; use Brightness Over Time to compare similar wavelengths. Skip if no region is selected.",
    target: '[data-walkthrough="analysis-spectrum"]',
    action: "spectrum-open",
  },
  {
    id: "spherex-products",
    title: "Open Spectral Imaging",
    description:
      "Choose Spectral Imaging for DR1 cubes, RGB, and calibrated differences. Cubes mix dates and have two blank channels. Differences use matching channel pixels within each exposure’s PSF calibration zone in a centered cutout up to 0.1°. For safety, unsuitable pairs are rejected. If no pair qualifies, read the rejection reasons and change the channel or dates. Geometry comes from Regions. Each job needs your explicit request.",
    target: '[data-walkthrough="analysis-products"]',
    action: "products-tab",
  },
  {
    id: "spherex-candidates",
    title: "Inspect Motion Candidates",
    description:
      "Choose Motion Candidates for this region. Its markers appear while this tab is open. Loading imagery does not start a search. Searches screen poor position fits, wavelength effects, and chains of stationary stars. A candidate is not a confirmed detection. Scores rank leads, not discovery probabilities. Incomplete or empty results do not prove nothing changed. Skip if no region is ready.",
    target: '[data-walkthrough="analysis-candidates"]',
    action: "candidates-open",
  },
  {
    id: "spherex-run-candidates",
    title: "Search When You Are Ready",
    description:
      "Run Candidate Search needs three usable independent times and motion supported within detector bands. A newer detector offers an explicit search while keeping previous evidence. Linking, catalog checks, and cutout images have separate time allowances. Failed catalog checks leave candidates unverified. Inspect Exposure Cutouts requires published images. Cancel affects everyone. Skip continues without processing when inputs or evidence are unavailable, or results already exist.",
    target: '[data-walkthrough="candidate-run"]',
    action: "candidate-submitted",
  },
  {
    id: "spherex-close-tools",
    title: "Return to the Timeline",
    description: "Close Analysis to reach the vertical timeline and viewing-region card.",
    target: '[data-walkthrough="analysis-close"]',
    action: "analysis-closed",
  },
  {
    id: "spherex-share",
    title: "Copy Your View Link",
    description:
      "Choose Share on the viewing-region or spectral-product card. Links do not save open panels, unfinished settings, or spectrum results. If copying fails, select the displayed link or skip this step.",
    target: '[data-walkthrough="share"]',
    action: "view-shared",
  },
  {
    id: "spherex-exit",
    title: "Leave the Region",
    description:
      "Choose Escape on the viewing-region or spectral-product card to leave the region or spectral product. Panning stays within the outlined region. Region exit restores wide-sky navigation and does not cancel background jobs. Skip if no region or product is selected.",
    target: '[data-walkthrough="region-exit"]',
    action: "region-exit",
  },
] as const satisfies readonly WalkthroughStep[];
