import { expect, test } from "bun:test";

import { type ComponentProps, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { AtlasRegionForm } from "../src/components/atlas-region-form";
import { benchmarks } from "../src/lib/atlas/benchmarks";
import { observationSelection } from "../src/lib/atlas/region-guide";

const noop = () => {};
const props: ComponentProps<typeof AtlasRegionForm> = {
  busy: false,
  cachedMessage: "",
  cachedResults: null,
  coverage: null,
  coverageMessage: "",
  exactRegion: null,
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

test("an exact cached result stays openable during an availability outage", () => {
  const exactRegion = {
    id: "cached",
    region_id: "region",
    parameters: {
      ra: 331,
      dec: -56,
      size_deg: 0.3,
      start_date: "2026-07-01",
      end_date: "2026-07-02",
      freq: "0.910um",
      collection: "spherex_dr1_qr3",
      pixel_scale_arcsec: 6.2,
      processing_version: "13",
    },
    state: "ready",
    counts: {},
    error: null,
    created_at: "",
    updated_at: "",
    published_generation_id: "generation",
    snapshots: [],
  } as const;
  const markup = renderToStaticMarkup(
    createElement(AtlasRegionForm, {
      ...props,
      exactRegion: { ...exactRegion, snapshots: [] },
      coverage: null,
      coverageMessage: "Availability unavailable.",
    }),
  );
  expect(markup).toContain("Open Cached Region");
  expect(markup).toContain("without using processing quota");
  const submit = markup.match(/<button[^>]*data-walkthrough="region-run"[^>]*>/)?.[0];
  expect(submit).toBeDefined();
  expect(submit).not.toMatch(/\sdisabled(?:=|>| )/);
  const normal = renderToStaticMarkup(createElement(AtlasRegionForm, { ...props, coverage: null }));
  expect(normal.match(/<button[^>]*data-walkthrough="region-run"[^>]*>/)?.[0]).toContain(' disabled=""');
});

test("suggested fields use broad editable settings and availability-driven dates", () => {
  const markup = renderToStaticMarkup(createElement(AtlasRegionForm, props));
  expect(benchmarks).toHaveLength(5);
  expect(markup).toContain("Coverage may be partial");
  for (const target of benchmarks) {
    expect(markup).toContain(target.name.replace("'", "&#x27;"));
    expect(target.size_deg).toBeGreaterThanOrEqual(0.5);
    expect(target.freq).toBe("0.750-5.000um");
    const coverage = {
      freq: target.freq,
      dates: ["2026-04-20", "2026-04-19", "2026-04-18"].map((date) => ({
        date,
        wavelengths: [{ freq: target.freq, photos: 1 }],
      })),
    };
    const selected = observationSelection(coverage, target.freq, "", "");
    expect(selected.start).toBe("2026-04-18");
    expect(selected.end).toBe("2026-04-20");
    expect(selected.photos).toBe(3);
  }
});

test("failed and pending availability never claim that dates are absent", () => {
  for (const [coverageMessage, expected] of [
    ["The observation index is still building.", "Availability Unavailable"],
    ["Finding indexed DR1 and QR3 dates and wavelengths…", "Checking Dates…"],
    ["", "Choose A Region"],
  ]) {
    const markup = renderToStaticMarkup(createElement(AtlasRegionForm, { ...props, coverageMessage }));
    expect(markup).toContain(expected);
    expect(markup).toContain("availability unknown");
    expect(markup).not.toContain("No Dates Available");
    expect(markup).not.toContain("0 candidate dates");
  }
  const empty = renderToStaticMarkup(createElement(AtlasRegionForm, { ...props, coverage: { dates: [] } }));
  expect(empty).toContain("No Dates Available");
  expect(empty).toContain("No DR1 or QR3 matches");
});

test("cached results remain distinct from unavailable live coverage", () => {
  const markup = renderToStaticMarkup(
    createElement(AtlasRegionForm, {
      ...props,
      coverageMessage: "The observation index is still building.",
      cachedResults: {
        cached: true,
        has_more: false,
        regions: [
          {
            id: "00000000-0000-5000-8000-000000000001",
            request_id: "00000000-0000-5000-8000-000000000002",
            geometry: { ra: 331, dec: -56, size_deg: 0.3, pixel_scale_arcsec: 6.2 as const, footprint: [] },
            parameters: {
              ra: 331,
              dec: -56,
              size_deg: 0.3,
              start_date: "2026-07-20",
              end_date: "2026-07-21",
              freq: "0.910um",
              collection: "spherex_dr1_qr3",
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
  expect(markup).toMatch(/<button[^>]*disabled[^>]*>Load Region/);
});

test("indexed fallback is disclosed even when its catalog is complete", () => {
  const markup = renderToStaticMarkup(
    createElement(AtlasRegionForm, {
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

test("same-field cached results appear alongside live availability and omit the active exact match", () => {
  const cachedA = {
    id: "00000000-0000-5000-8000-000000000001",
    request_id: "00000000-0000-5000-8000-000000000002",
    geometry: { ra: 331, dec: -56, size_deg: 0.3, pixel_scale_arcsec: 6.2 as const, footprint: [] },
    parameters: {
      ra: 331,
      dec: -56,
      size_deg: 0.3,
      start_date: "2026-07-01",
      end_date: "2026-07-02",
      freq: "0.910um" as const,
      collection: "spherex_dr1_qr3" as const,
      pixel_scale_arcsec: 6.2 as const,
      processing_version: "13",
    },
    state: "ready" as const,
    created_at: "2026-07-03T00:00:00Z",
    published_at: "2026-07-03T00:01:00Z",
    snapshots: [
      { id: "00000000-0000-5000-8000-000000000003", freq: "0.910um", cutoff_at: "2026-07-02T18:00:00Z", coverage: 0.4 },
    ],
  };
  const cachedB = {
    ...cachedA,
    request_id: "00000000-0000-5000-8000-000000000004",
    parameters: { ...cachedA.parameters, start_date: "2026-06-01", end_date: "2026-06-05" },
  };
  const markup = renderToStaticMarkup(
    createElement(AtlasRegionForm, {
      ...props,
      coverage: {
        freq: "0.910um",
        dates: [{ date: "2026-07-01", wavelengths: [{ freq: "0.910um", photos: 2 }] }],
      },
      cachedResults: { cached: true, has_more: false, regions: [cachedA, cachedB] },
      exactRegion: {
        id: cachedA.request_id,
        region_id: cachedA.id,
        parameters: cachedA.parameters,
        state: "ready",
        counts: {},
        error: null,
        created_at: "",
        updated_at: "",
        published_generation_id: cachedA.id,
        snapshots: cachedA.snapshots,
      },
    }),
  );
  expect(markup).toContain("Open Cached Region");
  expect(markup).toContain("2026-06-01 – 2026-06-05");
  expect(markup).not.toContain("2026-07-01 – 2026-07-02");
});
