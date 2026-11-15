import { describe, expect, test } from "bun:test";

import { Option } from "effect";

import {
  estimateMinutes,
  estimateText,
  observationSelection,
  parseCoordinates,
  parseCoverage,
  regionFromView,
} from "../src/lib/atlas/region-guide";

describe("region guidance", () => {
  test("availability spans dates and collections, and reports only overlapping supported wavelengths", () => {
    const coverage = parseCoverage(
      "t_min,em_min,em_max\n61279.1,9.07e-7,9.12e-7\n61279.2,9.07e-7,9.12e-7\n61280.9,9.28e-7,9.34e-7\n61281,1.1e-6,1.6e-6",
    );
    expect(coverage.dates.map((day) => day.date)).toEqual(["2026-08-29", "2026-08-28", "2026-08-27"]);
    expect(coverage.dates[0].wavelengths).toContainEqual({ freq: "1.250um", photos: 1 });
    expect(coverage.dates[1].wavelengths).toContainEqual({ freq: "0.931um", photos: 1 });
    expect(coverage.dates[2].wavelengths).toContainEqual({ freq: "0.910um", photos: 2 });
    expect(coverage.dates[2].wavelengths).toContainEqual({ freq: "0.750-1.090um", photos: 2 });
    expect(parseCoverage("t_min,em_min,em_max\n")).toEqual({ dates: [] });
  });

  test("invalid or truncated archive results never masquerade as empty coverage", () => {
    for (const text of [
      "upstream error",
      "t_min,em_min,em_max\nNaN,1,2",
      "t_min,em_min,em_max\n61279,2,1",
      `t_min,em_min,em_max\n${"61279,1,2\n".repeat(50001)}`,
    ])
      expect(() => parseCoverage(text)).toThrow();
  });
  test("estimates a minute range that covers the measured local runs", () => {
    // Measured runs (photos, seconds): every one falls inside the range.
    for (const [photos, seconds] of [
      [20, 114],
      [20, 170],
      [23, 210],
      [69, 574],
      [19, 176],
      [78, 877],
      [20, 162],
    ]) {
      const { low, high } = estimateMinutes(photos);
      expect(low * 60).toBeLessThanOrEqual(seconds + 60);
      expect(high * 60).toBeGreaterThanOrEqual(seconds);
    }
    expect(estimateMinutes(20)).toEqual({ low: 2, high: 5 });
    expect(estimateMinutes(1)).toEqual({ low: 1, high: 2 });
    expect(estimateText(0)).toBe("No matching DR1/QR3 records were found for these dates and wavelength range.");
    expect(estimateText(20)).toBe(
      "About 20 DR1/QR3 records match; usable images may differ. Estimated time: 2–5 minutes.",
    );
  });

  test("turns the current view into a region or asks to zoom in", () => {
    expect(regionFromView([-10, 20.123456], 0.5)).toEqual({ ok: true, ra: 350, dec: 20.12346, width: 0.5 });
    expect(regionFromView([10, 0], 0.01)).toMatchObject({ width: 0.05 });
    expect(regionFromView([10, 0], 1)).toMatchObject({ ok: true, width: 1 });
    expect(regionFromView([10, 0], 1.2)).toEqual({ ok: false, message: "Zoom in to load SPHEREx (max 1°)." });
  });

  test("parses decimal and sexagesimal coordinates and leaves names for lookup", () => {
    const wise = Option.getOrThrow(parseCoordinates("08h55m10.831s -07d14m42.53s"));
    expect(wise.ra).toBeCloseTo(133.795129, 5);
    expect(wise.dec).toBeCloseTo(-7.245147, 5);
    const colon = Option.getOrThrow(parseCoordinates("08:55:10.8 -07:14:42.5"));
    expect(colon.ra).toBeCloseTo(133.795, 3);
    expect(colon.dec).toBeCloseTo(-7.245139, 5);
    expect(Option.getOrThrow(parseCoordinates("269.452, 4.693"))).toEqual({ ra: 269.452, dec: 4.693 });
    expect(Option.getOrThrow(parseCoordinates("17 57 48.5 +04 41 36"))).toMatchObject({ dec: 4.693333333333333 });
    expect(Option.isNone(parseCoordinates("Barnard's Star"))).toBe(true);
    expect(Option.isNone(parseCoordinates("R Draconis"))).toBe(true);
    expect(Option.isNone(parseCoordinates("400 10"))).toBe(true);
    expect(Option.isNone(parseCoordinates("10 95"))).toBe(true);
    expect(Option.isNone(parseCoordinates("08h75m10s -07d14m42s"))).toBe(true);
    expect(Option.isNone(parseCoordinates("-00h30m00s +07d14m42s"))).toBe(true);
    expect(Option.isNone(parseCoordinates("-01h30m00s +07d14m42s"))).toBe(true);
  });
});

test("fixed observation choices recover stale selections and enforce the inclusive 31-day range", () => {
  const coverage = {
    dates: [
      { date: "2026-08-20", wavelengths: [{ freq: "0.931um" as const, photos: 3 }] },
      { date: "2026-07-21", wavelengths: [{ freq: "0.910um" as const, photos: 2 }] },
      { date: "2026-07-20", wavelengths: [{ freq: "0.910um" as const, photos: 5 }] },
      { date: "2026-06-20", wavelengths: [{ freq: "0.910um" as const, photos: 1 }] },
    ],
  };
  const selected = observationSelection(coverage, "0.910um", "2026-07-20", "2026-07-21");
  expect(selected).toMatchObject({ start: "2026-07-20", end: "2026-07-21", photos: 7 });
  expect(selected.selected).toHaveLength(2);
  expect(selected.ends.map((day) => day.date)).toEqual(["2026-07-21", "2026-07-20"]);
  const stale = observationSelection(coverage, "0.910um", "2026-01-01", "2026-08-20");
  expect(stale).toMatchObject({ start: "2026-07-20", end: "2026-07-21", photos: 7 });
  const boundary = observationSelection(coverage, "0.910um", "2026-06-20", "2026-07-20");
  expect(boundary).toMatchObject({ start: "2026-06-20", end: "2026-07-20", photos: 6 });
  expect(boundary.ends.map((day) => day.date)).not.toContain("2026-07-21");
  expect(observationSelection(coverage, "0.910um", "2026-07-19", "2026-07-22")).toMatchObject({
    start: "2026-07-20",
    end: "2026-07-21",
    photos: 7,
  });
  const changedBand = observationSelection(coverage, "0.931um", "2026-07-20", "2026-07-21");
  expect(changedBand).toMatchObject({ start: "2026-08-20", end: "2026-08-20", photos: 3 });
  expect(observationSelection({ dates: [coverage.dates[0]] }, "0.910um", "", "").freq).toBe("0.931um");
  expect(observationSelection(null, "0.910um", "2026-07-20", "2026-07-21")).toMatchObject({
    start: "",
    end: "",
    photos: 0,
    dates: [],
  });
});

test("new analysis favors the most recent multi-date window without exceeding 31 inclusive days", () => {
  const coverage = {
    dates: ["2026-10-01", "2026-08-20", "2026-08-19", "2026-07-21", "2026-07-20"].map((date) => ({
      date,
      wavelengths: [{ freq: "0.910um" as const, photos: 1 }],
    })),
  };
  expect(observationSelection(coverage, "0.910um", "", "")).toMatchObject({
    start: "2026-07-21",
    end: "2026-08-20",
    photos: 3,
  });
  expect(observationSelection({ dates: [coverage.dates[0]] }, "0.910um", "", "")).toMatchObject({
    start: "2026-10-01",
    end: "2026-10-01",
    photos: 1,
  });
  expect(observationSelection({ dates: [coverage.dates[0], coverage.dates[1]] }, "0.910um", "", "")).toMatchObject({
    start: "2026-10-01",
    end: "2026-10-01",
    photos: 1,
  });
});

test("changing From preserves a valid Through and clamps an invalid endpoint to the available interval", () => {
  const coverage = {
    dates: ["2026-08-20", "2026-07-21", "2026-07-20", "2026-06-20"].map((date) => ({
      date,
      wavelengths: [{ freq: "0.910um" as const, photos: 1 }],
    })),
  };
  expect(observationSelection(coverage, "0.910um", "2026-07-20", "2026-07-21")).toMatchObject({
    start: "2026-07-20",
    end: "2026-07-21",
    photos: 2,
  });
  expect(observationSelection(coverage, "0.910um", "2026-06-20", "2026-07-21")).toMatchObject({
    start: "2026-06-20",
    end: "2026-07-20",
    photos: 2,
  });
  expect(observationSelection(coverage, "0.910um", "2026-07-21", "2026-07-20")).toMatchObject({
    start: "2026-07-21",
    end: "2026-07-21",
    photos: 1,
  });
  expect(observationSelection(coverage, "0.910um", "2026-07-20", "2026-07-20")).toMatchObject({
    start: "2026-07-20",
    end: "2026-07-20",
    photos: 1,
  });
});

test("candidate defaults prefer three archive matches across dates and keep explicit choices", () => {
  const freq = "0.750-5.000um";
  const coverage = {
    freq,
    dates: ["2026-11-10", "2026-11-09", "2026-04-20", "2026-04-19", "2026-04-18"].map((date) => ({
      date,
      wavelengths: [{ freq, photos: 1 }],
    })),
  };
  expect(observationSelection(coverage, freq, "", "")).toMatchObject({
    start: "2026-04-18",
    end: "2026-04-20",
    photos: 3,
  });
  expect(observationSelection(coverage, freq, "2026-11-09", "2026-11-10")).toMatchObject({
    start: "2026-11-09",
    end: "2026-11-10",
    photos: 2,
  });
});

test("candidate defaults avoid extra observations once the shortest useful interval is found", () => {
  const freq = "0.750-5.000um";
  const coverage = {
    freq,
    dates: ["2026-11-10", "2026-11-09", "2026-11-08"].map((date) => ({ date, wavelengths: [{ freq, photos: 2 }] })),
  };
  expect(observationSelection(coverage, freq, "", "")).toMatchObject({
    start: "2026-11-09",
    end: "2026-11-10",
    photos: 4,
  });
});
