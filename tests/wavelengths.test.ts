import { expect, test } from "bun:test";

import { Schema } from "effect";

import { observationSelection, parseCoverage } from "../src/lib/atlas/region-guide";
import { RegionInput, regionParameters, regionRequestKey } from "../src/lib/atlas/regions";
import { Wavelength, wavelengthLimits, WAVELENGTHS } from "../src/lib/atlas/wavelengths";

test("wavelength presets and canonical custom bounds are validated at admission", () => {
  for (const freq of [...WAVELENGTHS, "0.800-1.050um", "0.750-5.000um"]) {
    expect(Schema.is(Wavelength)(freq)).toBe(true);
    const [low, high] = wavelengthLimits(freq);
    expect(low).toBeGreaterThanOrEqual(0.75);
    expect(high).toBeLessThanOrEqual(5);
    expect(low).toBeLessThan(high);
  }
  for (const freq of [
    "0.749-1.000um",
    "1.000-5.001um",
    "1.000-1.000um",
    "2.000-1.000um",
    "0.8-1.05um",
    "NaN-1.000um",
    "../../secret",
  ]) {
    expect(Schema.is(Wavelength)(freq)).toBe(false);
    expect(() => wavelengthLimits(freq)).toThrow();
  }
  expect(wavelengthLimits("0.910um")).toEqual([0.9075, 0.9125]);
  expect(wavelengthLimits("0.800-1.050um")).toEqual([0.8, 1.05]);
});

test("range-specific dates cannot silently change the requested range or reuse stale availability", () => {
  const freq = "0.800-1.050um";
  const coverage = parseCoverage("t_min,em_min,em_max\n61279,8e-7,1.1e-6\n61280,9e-7,1.1e-6\n61281,2e-6,3e-6", freq);
  expect(coverage.freq).toBe(freq);
  const selected = observationSelection(coverage, freq, "2026-08-27", "2026-08-28");
  expect(selected).toMatchObject({ freq, photos: 2, start: "2026-08-27", end: "2026-08-28" });
  expect(selected.selected).toHaveLength(2);
  expect(observationSelection(coverage, "1.250um", "", "")).toMatchObject({ freq: "1.250um", photos: 0, dates: [] });
  expect(observationSelection(parseCoverage("t_min,em_min,em_max\n", freq), freq, "", "").freq).toBe(freq);
});

test("the fixed range is persisted and separates cached requests", () => {
  const input = Schema.decodeUnknownSync(RegionInput)({
    ra: 10,
    dec: 20,
    size_deg: 0.3,
    start_date: "2026-07-01",
    end_date: "2026-07-02",
    freq: "0.800-1.050um",
  });
  expect(regionParameters(input).freq).toBe("0.800-1.050um");
  expect(regionRequestKey(input)).not.toBe(regionRequestKey({ ...input, freq: "0.800-1.060um" }));
  expect(regionRequestKey(input)).not.toBe(regionRequestKey({ ...input, freq: "0.910um" }));
});
