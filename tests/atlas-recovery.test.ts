import { expect, test } from "bun:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { AtlasAnalysisPanel } from "../src/components/atlas-analysis-panel";
import type { RegionRequest } from "../src/lib/atlas/regions";

function render(state: RegionRequest["state"], age: number, photos = 0, createdAge = age) {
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
      collection: "spherex_qr3",
      pixel_scale_arcsec: 6.2,
    },
    state,
    counts: { discovered: photos },
    error: null,
    created_at: new Date(Date.now() - createdAge).toISOString(),
    updated_at,
    published_generation_id: null,
    snapshots: [],
  };
  const fields = {
    ra: "0",
    dec: "0",
    width: "0.3",
    start: "2026-07-23",
    end: "2026-07-23",
    freq: "0.910um" as const,
    setRa: noop,
    setDec: noop,
    setWidth: noop,
    setStart: noop,
    setEnd: noop,
    setFreq: noop,
    preview: noop,
  };
  return renderToStaticMarkup(
    createElement(AtlasAnalysisPanel, {
      job,
      fields,
      active: ["queued", "discovering", "reading", "processing", "publishing"].includes(state),
      busy: false,
      estimate: "",
      finding: false,
      findMessage: "",
      message: "",
      stage: state,
      statusError: "",
      onCancel: noop,
      onRefresh: noop,
      onRetry: noop,
      onFind: noop,
      onFindChange: noop,
      onSelectMap: noop,
      onSubmit: noop,
      onUseView: noop,
      viewMessage: "",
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
  expect(running).toContain("This request was created longer ago than the estimated processing time.");
  expect(running).not.toContain(">Retry</button>");
  const stalled = render("processing", 121_000, 20, 360_000);
  expect(stalled).toContain("No recent updates. Retry to resume processing.");
  expect(stalled).toContain(">Retry</button>");
  expect(stalled).not.toContain("Recent updates have been received.");
});
