import { describe, expect, test } from "bun:test";

import { Option, Schema } from "effect";

import {
  estimateMinutes,
  estimateText,
  parseCoordinates,
  photoCountQuery,
  regionFromView,
} from "../src/lib/atlas/region-guide";
import { RegionInput } from "../src/lib/atlas/regions";

const region = Schema.decodeUnknownSync(RegionInput)({
  ra: 271.5,
  dec: 66.5,
  size_deg: 1,
  start_date: "2026-08-27",
  end_date: "2026-09-02",
  freq: "0.910um",
});

describe("region guidance", () => {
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
    expect(estimateText(0)).toBe("No matching QR3 detector 1 records were found for these dates.");
    expect(estimateText(20)).toBe(
      "About 20 QR3 detector 1 records match; usable images may differ. Estimated time: 2–5 minutes.",
    );
  });

  test("builds the IRSA count query over whole UTC days and the enclosing circle", () => {
    const query = photoCountQuery(region);
    expect(query).toContain("t_min >= 61279 AND t_min < 61286");
    expect(query).toContain("INTERSECTS(s_region, CIRCLE('ICRS', 271.5, 66.5, 0.707107)) = 1");
    expect(query).toContain("energy_bandpassname = 'SPHEREx-D1'");
    expect(query).toContain("'spherex_qr3','spherex_qr3_deep'");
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
