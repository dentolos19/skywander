import { expect, test } from "bun:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { SkyViewer } from "../src/components/sky-viewer";
import { inView, maxFov, observeSkyZoom, parseMapSearch } from "../src/lib/sky/map";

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
  expect(() => parseMapSearch({ candidate: "../candidate" })).toThrow();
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
  expect(exploration).toContain("Space Tekong Sky Viewer");
  expect(exploration).toContain('aria-label="Sky Viewer"');
  expect(exploration).toContain("Search the Sky…");
  expect(exploration).not.toContain("Atlas Map");
  expect(exploration).toContain("Identify Object");
  expect(exploration).toContain("Library</button>");
  expect(exploration).not.toContain("Analysis</button>");
  expect(exploration).not.toContain("Regions</button>");
  expect(exploration).not.toContain("Cached Regions");
  expect(exploration).not.toContain("SPHEREx Timeline");
  const analysis = render("spherex");
  expect(analysis).not.toContain("Library</button>");
  expect(analysis).toContain("Analysis</button>");
  expect(analysis).not.toContain("Regions</button>");
  expect(analysis).toContain("Analysis contains New Analysis and Regions tabs");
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
      world2pix: () => (point ? ([...point] as [number, number]) : null),
    };
    expect(inView(view, 248, 66)).toBe(visible);
  }
});
