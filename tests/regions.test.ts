import { describe, expect, test } from "bun:test";

import { Schema } from "effect";

import {
  PROCESSING_VERSION,
  regionFootprint,
  RegionInput,
  RegionParameters,
  regionParameters,
  regionRequestKey,
} from "../src/lib/atlas/regions";

const parse = Schema.decodeUnknownSync(RegionInput);
const region = { ra: 0, dec: 0, size_deg: 0.3, start_date: "2026-07-01", end_date: "2026-07-31", freq: "0.910um" };

describe("region requests", () => {
  test("validates bounded inputs and normalizes equivalent sky coordinates", () => {
    expect(regionRequestKey(parse(region))).toBe(regionRequestKey(parse({ ...region, ra: 360, dec: -0 })));
    expect(JSON.parse(regionRequestKey(parse(region))).collections).toEqual(["spherex_dr1", "spherex_qr3"]);
    expect(() => parse({ ...region, end_date: "2026-08-01" })).toThrow();
    expect(() => parse({ ...region, end_date: "2026-02-31" })).toThrow();
    expect(() => parse({ ...region, size_deg: 1.01 })).toThrow();
    expect(() => parse({ ...region, freq: "1.0um" })).toThrow();
  });

  test("persists the processing version without changing canonical key order", () => {
    const input = parse(region);
    const { processing_version, ...parameters } = regionParameters(input);
    expect(processing_version).toBe(PROCESSING_VERSION);
    expect(regionRequestKey(input)).toBe(
      JSON.stringify({
        ra: 0,
        dec: 0,
        size_deg: 0.3,
        start_date: "2026-07-01",
        end_date: "2026-07-31",
        freq: "0.910um",
        collection: "spherex_dr1_qr3",
        pixel_scale_arcsec: 6.2,
        collections: ["spherex_dr1", "spherex_qr3"],
        processing_version: PROCESSING_VERSION,
      }),
    );
    expect(() => Schema.decodeUnknownSync(RegionParameters)(parameters)).toThrow();
    expect(() =>
      Schema.decodeUnknownSync(RegionParameters)({ ...parameters, collection: "spherex_qr3", processing_version }),
    ).toThrow();
  });

  test("keeps TAN footprint corners finite across RA wrap and poles", () => {
    const wrapped = regionFootprint(0, 0, 0.3);
    expect(wrapped.some(([ra]) => ra > 359)).toBe(true);
    expect(wrapped.some(([ra]) => ra < 1)).toBe(true);
    for (const [ra, dec] of regionFootprint(300, 90, 1)) {
      expect(ra).toBeGreaterThanOrEqual(0);
      expect(ra).toBeLessThan(360);
      expect(Number.isFinite(dec)).toBe(true);
      expect(dec).toBeLessThanOrEqual(90);
    }
  });
});

test("the greeting offers finished regions once each, named targets first", async () => {
  const { readyRegions } = await import("../src/lib/atlas/regions");
  type Region = Parameters<typeof readyRegions>[0][number];
  const region = (ra: number, dec: number, dates: number) =>
    ({ parameters: { ra, dec }, snapshots: Array(dates).fill({}) }) as unknown as Region;
  const plain = region(10, 20, 9);
  const barnard = region(269.452077, 4.693365, 2);
  const repeated = region(269.452077, 4.693365, 1);
  const indi = region(331.044147, -56.782844, 3);
  expect(readyRegions([plain, repeated, region(1, 1, 0), barnard, indi])).toEqual([indi, barnard, plain]);
  expect(readyRegions([])).toEqual([]);
});
