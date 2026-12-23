import { expect, test } from "bun:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { SkyViewer } from "../src/components/sky-viewer";
import { regionFootprint, regionHalfWidth } from "../src/lib/atlas/regions";
import {
  constrainRegion,
  inView,
  isComparisonAllowed,
  maxFov,
  observeSkyZoom,
  parseMapSearch,
} from "../src/lib/sky/map";

test("focused navigation stays inside the same TAN boundary across RA wrap and poles", () => {
  const free: [number, number] = [40, 20];
  expect(constrainRegion(free, null)).toBe(free);
  for (const [ra, dec] of [
    [0, 0],
    [359.9, 66],
    [250, 90],
    [120, -90],
  ]) {
    const region = { ra, dec, size_deg: 0.3 };
    for (const point of regionFootprint(ra, dec, region.size_deg)) expect(constrainRegion(point, region)).toBe(point);
    for (const point of [
      [180, 0],
      [45, 85],
      [300, -85],
    ] as [number, number][]) {
      const bounded = constrainRegion(point, region);
      expect(bounded[0]).toBeGreaterThanOrEqual(0);
      expect(bounded[0]).toBeLessThan(360);
      expect(Math.abs(bounded[1])).toBeLessThanOrEqual(90);
      expect(constrainRegion(bounded, region)).toBe(bounded);
    }
  }
  const edge = (Math.atan((regionHalfWidth(0.3) * Math.PI) / 180) * 180) / Math.PI;
  expect(constrainRegion([5, 0], { ra: 0, dec: 0, size_deg: 0.3 })[0]).toBeCloseTo(edge, 10);
  expect(constrainRegion([355, 0], { ra: 0, dec: 0, size_deg: 0.3 })[0]).toBeCloseTo(360 - edge, 10);
});

test("zoom and resize events refresh overlays and release listeners", () => {
  const target = new EventTarget();
  const controller = new AbortController();
  let size: [number, number] = [1280, 720];
  let zooms = 0;
  let resizes = 0;
  observeSkyZoom(
    target,
    { getSize: () => size },
    () => zooms++,
    () => resizes++,
    controller.signal,
  );

  target.dispatchEvent(new Event("AL:zoom.changed"));
  expect([zooms, resizes]).toEqual([1, 0]);
  size = [390, 844];
  target.dispatchEvent(new Event("AL:zoom.changed"));
  expect([zooms, resizes]).toEqual([2, 1]);
  target.dispatchEvent(new Event("AL:zoom.changed"));
  expect([zooms, resizes]).toEqual([3, 1]);
  controller.abort();
  target.dispatchEvent(new Event("AL:zoom.changed"));
  expect([zooms, resizes]).toEqual([3, 1]);
});

test("candidate links restore only valid candidate identities", () => {
  expect(parseMapSearch({ candidate: "a123456789abcdef" }).candidate).toBe("a123456789abcdef");
  expect(parseMapSearch({ candidate: "" }).candidate).toBeUndefined();
  expect(parseMapSearch({ candidate: "../candidate" }).candidate).toBeUndefined();
});

test("shared comparison and overlay parameters are bounded and canonical", () => {
  const id = "abcdef00-0000-5000-8000-000000000002";
  expect(parseMapSearch({})).toMatchObject({ compare: "off", compare_fade: 0.5, overlays: [] });
  expect(
    parseMapSearch({
      compare: "fade",
      compare_snapshot: id.toUpperCase(),
      compare_fade: "0.35",
      overlays: "wise,gaia,wise",
    }),
  ).toMatchObject({ compare: "fade", compare_snapshot: id, compare_fade: 0.35, overlays: ["gaia", "wise"] });
  for (const value of [
    { compare: "invalid" },
    { compare_snapshot: "../secret" },
    { compare_fade: "1.1" },
    { compare_fade: "NaN" },
    { overlays: "gaia,other" },
  ])
    expect(parseMapSearch(value)).toEqual(parseMapSearch({}));
});

test("only a distinct local or confirmed compatible date can load as a comparison", () => {
  const local = [{ id: "local" }];
  const compatible = [{ id: "compatible" }];
  expect(isComparisonAllowed("current", "local", local, [])).toBe(true);
  expect(isComparisonAllowed("current", "compatible", local, compatible)).toBe(true);
  expect(isComparisonAllowed("current", "compatible", local, [])).toBe(false);
  expect(isComparisonAllowed("current", "current", local, compatible)).toBe(false);
  expect(isComparisonAllowed(undefined, "local", local, compatible)).toBe(false);
});

test("region zoom limits retain close-up framing in either projection and release to the full sky", () => {
  for (const projection of ["AIT", "SIN"] as const) {
    expect(maxFov(projection, 0.05)).toBeCloseTo(0.15);
    expect(maxFov(projection, 0.3)).toBeCloseTo(0.9);
    expect(maxFov(projection, 1)).toBe(3);
  }
  expect(maxFov("AIT")).toBe(360);
  expect(maxFov("SIN")).toBe(180);
});

test("SPHEREx controls appear only in analysis mode", () => {
  const request = "00000000-0000-5000-8000-000000000001";
  const render = (mode: string) =>
    renderToStaticMarkup(createElement(SkyViewer, { initial: parseMapSearch({ mode, request }) }));
  const exploration = render("explore");
  expect(exploration).toContain("Skywander Sky Viewer");
  expect(exploration).toContain('aria-label="Sky Viewer"');
  expect(exploration).toContain("Search the Sky…");
  expect(exploration).not.toContain("Atlas Map");
  expect(exploration).toContain("Identify Object");
  expect(exploration).not.toContain('data-walkthrough="tools"');
  expect(exploration).toContain("Library</button>");
  expect(exploration).not.toContain("Analysis</button>");
  expect(exploration).not.toContain("Regions</button>");
  expect(exploration).not.toContain("Cached Regions");
  expect(exploration).not.toContain("SPHEREx Timeline");
  const analysis = render("spherex");
  expect(analysis).not.toContain("Library</button>");
  expect(analysis).toContain("Analysis</button>");
  expect(analysis).toContain("Regions</button>");
  expect(analysis).toContain("Analysis contains Compare Images, Brightness, Motion Candidates, and Spectral Imaging");
  expect(analysis).not.toContain('data-walkthrough="tools"');
  expect(analysis).not.toContain('data-walkthrough="view"');
  expect(analysis).toContain("Cached Regions");
  expect(analysis).not.toContain('aria-label="SPHEREx Region Controls"');
  expect(analysis).not.toContain("SPHEREx Timeline");
  const noRegion = renderToStaticMarkup(createElement(SkyViewer, { initial: parseMapSearch({ mode: "spherex" }) }));
  expect(noRegion).not.toContain("SPHEREx Timeline");
  expect(noRegion).not.toContain("No SPHEREx Imagery Yet");
});

test("initial loading exposes mode choices without presenting a retry as an error", () => {
  for (const mode of ["explore", "spherex"] as const) {
    const markup = renderToStaticMarkup(createElement(SkyViewer, { initial: parseMapSearch({ mode }) }));
    expect(markup).toContain('aria-label="Viewer Mode"');
    expect(markup).toContain(`aria-label="Free Exploration" aria-pressed="${mode === "explore"}"`);
    expect(markup).toContain(`aria-label="SPHEREx Analysis" aria-pressed="${mode === "spherex"}"`);
    expect(markup).toContain('role="status" aria-busy="true"');
    expect(markup).toContain('data-slot="skeleton"');
    expect(markup).not.toContain("Try Again");
  }
});

test("region navigation distinguishes visible, off-screen, and unprojectable sky positions", () => {
  for (const [point, visible] of [
    [[400, 300], true],
    [[0, 0], true],
    [[799, 599], true],
    [[-1, 300], false],
    [[800, 300], false],
    [[400, -1], false],
    [[400, 600], false],
    [null, false],
    [[Number.NaN, 300], false],
  ] as const) {
    const view = {
      getSize: (): [number, number] => [800, 600],
      getFov: (): [number, number] => [0.6, 0.4],
      world2pix: () => (point ? ([...point] as [number, number]) : null),
    };
    expect(inView(view, 248, 66, 0.3)).toBe(visible);
  }
});

test("selecting a region zooms in from all-sky even when its center is visible", () => {
  for (const fov of [360, 180, 3.6, 0.91, 0.9, 0.6, 0.3]) {
    const view = {
      getSize: (): [number, number] => [800, 600],
      world2pix: (): [number, number] => [400, 300],
      getFov: (): [number, number] => [fov, fov],
    };
    expect(inView(view, 331, -56, 0.3)).toBe(fov <= 0.9);
  }
});
