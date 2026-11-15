import { expect, test } from "bun:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { ExposureComparison } from "../src/components/atlas-exposure-comparison";
import { compareExposurePixels } from "../src/lib/atlas/exposure-compare";

const a = new Uint8ClampedArray([25, 25, 25, 255, 150, 150, 150, 255, 30, 30, 30, 0, 60, 60, 60, 255]);
const b = new Uint8ClampedArray([75, 75, 75, 255, 50, 50, 50, 255, 200, 200, 200, 255, 80, 80, 80, 0]);

test("add averages only pixels with data in both exposures", () => {
  const result = compareExposurePixels(a, b, "add");
  expect(result.overlap).toBe(2);
  expect([...result.pixels]).toEqual([50, 50, 50, 255, 100, 100, 100, 255, 0, 0, 0, 0, 0, 0, 0, 0]);
});

test("difference uses signed B minus A with transparent missing coverage", () => {
  const result = compareExposurePixels(a, b, "difference");
  expect(result.overlap).toBe(2);
  expect([...result.pixels]).toEqual([50, 0, 0, 255, 0, 100, 100, 255, 0, 0, 0, 0, 0, 0, 0, 0]);
});

test("empty overlap stays transparent and incompatible buffers are rejected", () => {
  const result = compareExposurePixels(
    new Uint8ClampedArray([40, 40, 40, 0]),
    new Uint8ClampedArray([20, 20, 20, 255]),
    "difference",
  );
  expect(result.overlap).toBe(0);
  expect([...result.pixels]).toEqual([0, 0, 0, 0]);
  expect(() => compareExposurePixels(a, new Uint8ClampedArray(3), "add")).toThrow();
});

test("unchanged covered pixels stay opaque and black in the difference", () => {
  const pixel = new Uint8ClampedArray([80, 80, 80, 255]);
  const result = compareExposurePixels(pixel, pixel, "difference");
  expect(result.overlap).toBe(1);
  expect([...result.pixels]).toEqual([0, 0, 0, 255]);
});

test("comparison identifies both exposures and explains its visual limitations", () => {
  const sequence = {
    available: true as const,
    generation: "00000000-0000-4000-8000-000000000002",
    width: 2,
    height: 2,
    frames_total: 2,
    frames: [
      {
        observation_id: "first",
        t: "2026-08-05T10:00:00Z",
        coverage: 0.75,
        wavelength_min_um: 0.9,
        wavelength_max_um: 0.95,
      },
      {
        observation_id: "second",
        t: "2026-08-06T10:00:00Z",
        coverage: 0.5,
        wavelength_min_um: 1,
        wavelength_max_um: 1.05,
      },
    ],
  };
  const markup = renderToStaticMarkup(createElement(ExposureComparison, { sequence, src: "/sprite.png" }));
  expect(markup).toContain("Exposure A (UTC)");
  expect(markup).toContain("Exposure B (UTC)");
  expect(markup).toContain("Exposure ID: first");
  expect(markup).toContain("Exposure ID: second");
  expect(markup).toContain("75%");
  expect(markup).toContain("1.000–1.050");
  expect(markup).toContain("not calibrated flux or a detection");
});
