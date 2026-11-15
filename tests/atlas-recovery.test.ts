import { expect, test } from "bun:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { AtlasRegionDetails } from "../src/components/atlas-region-details";
import { AtlasRegionDirectory } from "../src/components/atlas-region-directory";
import { PROCESSING_VERSION, type RegionRequest } from "../src/lib/atlas/regions";

function render(
  state: RegionRequest["state"],
  age: number,
  photos = 0,
  createdAge = age,
  processed = 0,
  detecting = 0,
  directory = false,
  indexPartial = 0,
) {
  const noop = () => {};
  const updated_at = new Date(Date.now() - age).toISOString();
  const job: RegionRequest = {
    id: "00000000-0000-5000-8000-000000000001",
    region_id: "00000000-0000-5000-8000-000000000002",
    parameters: {
      ra: 0,
      dec: 0,
      size_deg: 0.3,
      start_date: "2026-07-23",
      end_date: "2026-07-23",
      freq: "0.910um",
      collection: "spherex_dr1_qr3",
      pixel_scale_arcsec: 6.2,
      processing_version: PROCESSING_VERSION,
    },
    state,
    counts: { discovered: photos, processed, detecting, ...(indexPartial ? { index_partial: indexPartial } : {}) },
    error: null,
    created_at: new Date(Date.now() - createdAge).toISOString(),
    updated_at,
    published_generation_id: null,
    snapshots: [],
  };
  if (directory)
    return renderToStaticMarkup(
      createElement(AtlasRegionDirectory, {
        directory: {
          regions: [],
          processing: ["queued", "discovering", "reading", "processing", "publishing"].includes(state) ? [job] : [],
          failed: ["failed", "canceled", "limited"].includes(state) ? [job] : [],
          busy: false,
          message: "",
          canceling: undefined,
          cancelError: undefined,
          retrying: undefined,
          lastChange: undefined,
          changeVersion: { current: 0 },
          cancel: async () => {},
          retry: async () => {},
          note: noop,
        },
        onOpen: noop,
      }),
    );
  return renderToStaticMarkup(
    createElement(AtlasRegionDetails, {
      job,
      active: ["queued", "discovering", "reading", "processing", "publishing"].includes(state),
      busy: false,
      candidates: null,
      candidateError: "",
      message: "",
      statusError: "",
      onCancel: noop,
      onRefresh: noop,
      onRetry: noop,
      onBack: noop,
      onUseSettings: noop,
    }),
  );
}

test("stalled active stages offer a guarded retry while recent heartbeats do not", () => {
  for (const state of ["discovering", "reading", "processing", "publishing"] as const) {
    expect(render(state, 121_000)).toContain(">Retry</button>");
    expect(render(state, 121_000)).toContain("No recent updates.");
    expect(render(state, 119_000)).not.toContain(">Retry</button>");
  }
});

test("queued and terminal recovery retain their existing conditions", () => {
  expect(render("queued", 31_000)).toContain(">Retry</button>");
  expect(render("queued", 29_000)).not.toContain(">Retry</button>");
  for (const state of ["failed", "canceled", "limited"] as const) expect(render(state, 0)).toContain(">Retry</button>");
  for (const state of ["ready", "empty"] as const) expect(render(state, 121_000)).not.toContain(">Retry</button>");
});

test("slow requests with recent heartbeats keep guidance while stalled requests offer recovery", () => {
  const running = render("processing", 0, 20, 360_000);
  expect(running).toContain("Taking longer than estimated; updates are still arriving.");
  expect(running).not.toContain(">Retry</button>");
  const stalled = render("processing", 121_000, 20, 360_000);
  expect(stalled).toContain("No recent updates. Retry to resume processing.");
  expect(stalled).toContain(">Retry</button>");
  expect(stalled).not.toContain("Recent updates have been received.");
});

test("region details expose real stage progress without calling candidate search complete", () => {
  const markup = render("processing", 0, 20, 0, 7);
  expect(markup).toContain('role="progressbar"');
  expect(markup).toContain('aria-valuenow="7"');
  expect(markup).toContain('aria-valuemax="20"');
  expect(markup).toContain("Cancel Processing");
  expect(markup).toContain("Canceling stops it for everyone.");
  const detection = render("publishing", 0, 20, 0, 20, 1);
  expect(detection).toContain("Publishing Images");
  expect(detection).not.toContain("Checking exposures for possible changes");
  expect(detection).not.toContain("Candidate Search: Complete");
  expect(detection).not.toContain("Refresh Analysis");
});

test("legacy detection flags never label region publication as a candidate search", () => {
  for (const [state, stage] of [
    ["queued", "Queued"],
    ["discovering", "Finding Observations"],
    ["reading", "Reading Source Data"],
    ["processing", "Processing Images"],
  ] as const) {
    const markup = render(state, 0, 20, 0, 7, 1);
    const directory = render(state, 0, 20, 0, 7, 1, true);
    expect(markup).not.toContain("Searching For Candidates");
    expect(markup).not.toContain("Image processing is complete.");
    expect(directory).toContain(stage);
    expect(directory).not.toContain("Searching For Candidates");
  }
  expect(render("publishing", 0, 20, 0, 20, 1)).toContain("Publishing Images");
  expect(render("publishing", 0, 20, 0, 20, 1, true)).toContain("Publishing Images");
});

test("empty imagery guides visitors to different observations without implying metadata guarantees usable pixels", () => {
  const empty = render("empty", 0, 1);
  expect(empty).toContain("Change Observations");
  expect(empty).toContain("cover this field at other wavelengths");
  expect(empty).toContain("refreshing the same settings may return the same result");
  expect(render("ready", 0, 1)).not.toContain("Change Observations");
  expect(render("empty", 0)).toContain("Archive metadata can appear before image discovery updates.");
});

test("partial-index analyses disclose that their results may be incomplete", () => {
  for (const state of ["processing", "ready", "empty"] as const) {
    const markup = render(state, 0, 1, 0, 1, 0, false, 1);
    expect(markup).toContain("Partial observation index.");
    expect(markup).toContain("Refresh after indexing progresses to find more observations.");
    expect(render(state, 0, 1)).not.toContain("incomplete observation index");
  }
});

test("directory cards offer accessible icon actions for their lifecycle", () => {
  const processing = render("processing", 0, 3, 0, 1, 0, true);
  expect(processing).toContain('aria-label="Cancel processing at RA 0.000°, Dec 0.000°"');
  expect(processing).not.toContain(">Cancel</button>");
  expect(processing).toContain('data-size="icon-sm"');
  for (const state of ["failed", "limited", "canceled"] as const) {
    const failed = render(state, 0, 3, 0, 1, 0, true);
    expect(failed).toContain('aria-label="Retry processing at RA 0.000°, Dec 0.000°"');
    expect(failed).not.toContain('aria-label="Cancel processing');
    expect(failed).toContain("lucide-rotate-ccw");
  }
});
