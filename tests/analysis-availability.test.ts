import { expect, test } from "bun:test";

import { type ComponentProps, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { AtlasAnalysisPanel } from "../src/components/atlas-analysis-panel";
import { benchmarks } from "../src/lib/atlas/benchmarks";
import { observationSelection } from "../src/lib/atlas/region-guide";

const noop = () => {};
const props: ComponentProps<typeof AtlasAnalysisPanel> = {
  busy: false,
  estimate: "",
  finding: false,
  findMessage: "",
  message: "",
  viewMessage: "",
  onCoverageRetry: noop,
  onOpenCached: noop,
  onFind: noop,
  onFindChange: noop,
  onSelectTarget: noop,
  onSelectMap: noop,
  onSubmit: noop,
  onUseView: noop,
  fields: {
    ra: "331",
    dec: "-56",
    width: "0.3",
    start: "",
    end: "",
    freq: "0.910um",
    setRa: noop,
    setDec: noop,
    setWidth: noop,
    setStart: noop,
    setEnd: noop,
    setFreq: noop,
    preview: noop,
  },
};

test("suggested fields provide editable settings for a two-date analysis", () => {
  const markup = renderToStaticMarkup(createElement(AtlasAnalysisPanel, props));
  expect(benchmarks).toHaveLength(5);
  expect(markup).toContain("Coverage may be partial");
  for (const target of benchmarks) {
    expect(markup).toContain(target.name.replace("'", "&#x27;"));
    const interval = Date.parse(target.end_date) - Date.parse(target.start_date);
    expect(interval).toBeGreaterThan(0);
    expect(interval).toBeLessThanOrEqual(30 * 86_400_000);
    const coverage = {
      dates: [target.end_date, target.start_date].map((date) => ({
        date,
        wavelengths: [{ freq: target.freq, photos: 1 }],
      })),
    };
    const selected = observationSelection(coverage, target.freq, target.start_date, target.end_date);
    expect(selected.start).toBe(target.start_date);
    expect(selected.end).toBe(target.end_date);
    expect(selected.photos).toBe(2);
  }
});

test("failed and pending availability never claim that dates are absent", () => {
  for (const [coverageMessage, expected] of [
    ["The observation index is still building.", "Availability Unavailable"],
    ["Finding indexed DR1 and QR3 dates and wavelengths…", "Checking Dates…"],
    ["", "Choose A Region"],
  ]) {
    const markup = renderToStaticMarkup(createElement(AtlasAnalysisPanel, { ...props, coverageMessage }));
    expect(markup).toContain(expected);
    expect(markup).toContain("availability unknown");
    expect(markup).not.toContain("No Dates Available");
    expect(markup).not.toContain("0 candidate dates");
  }
  const empty = renderToStaticMarkup(createElement(AtlasAnalysisPanel, { ...props, coverage: { dates: [] } }));
  expect(empty).toContain("No Dates Available");
  expect(empty).toContain("No DR1 or QR3 matches");
});

test("cached results remain distinct from unavailable live coverage", () => {
  const markup = renderToStaticMarkup(
    createElement(AtlasAnalysisPanel, {
      ...props,
      coverageMessage: "The observation index is still building.",
      cachedResults: {
        cached: true,
        has_more: false,
        regions: [
          {
            id: "00000000-0000-5000-8000-000000000001",
            request_id: "00000000-0000-5000-8000-000000000002",
            geometry: { ra: 331, dec: -56, size_deg: 0.3, pixel_scale_arcsec: 6.2, footprint: [] },
            parameters: {
              ra: 331,
              dec: -56,
              size_deg: 0.3,
              start_date: "2026-07-20",
              end_date: "2026-07-21",
              freq: "0.910um",
              collection: "spherex_qr3",
              pixel_scale_arcsec: 6.2,
              processing_version: "5",
            },
            state: "ready",
            created_at: "2026-07-22T00:00:00Z",
            published_at: "2026-07-22T00:01:00Z",
            snapshots: [
              {
                id: "00000000-0000-5000-8000-000000000003",
                freq: "0.910um",
                cutoff_at: "2026-07-21T18:00:00Z",
                coverage: 0.25,
              },
            ],
          },
        ],
      },
    }),
  );
  expect(markup).toContain("The observation index is still building");
  expect(markup).toContain("do not describe all current archive observations");
  expect(markup).toContain("Open Cached Result");
  expect(markup).toContain("2026-07-21");
  expect(markup).not.toContain("No Dates Available");
  expect(markup).toMatch(/<button[^>]*disabled[^>]*>Run Analysis/);
});

test("indexed fallback is disclosed even when its catalog is complete", () => {
  const markup = renderToStaticMarkup(
    createElement(AtlasAnalysisPanel, {
      ...props,
      coverage: {
        source: "index",
        dates: [],
        index: { complete: true, published: 2, partitions: 2, updated_at: null },
      },
    }),
  );
  expect(markup).toContain("Live IRSA availability is unavailable. Showing indexed observations.");
  expect(markup).not.toContain("more dates may become available");
});
