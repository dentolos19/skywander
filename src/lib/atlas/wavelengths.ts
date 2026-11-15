import { Schema } from "effect";

import processing from "../../../src-worker/processing-version.json";

export const WAVELENGTHS = Object.keys(processing.wavelengths);

function limits(value: string): readonly [number, number] | undefined {
  if (Object.hasOwn(processing.wavelengths, value))
    return processing.wavelengths[value as keyof typeof processing.wavelengths] as [number, number];
  const match = /^(\d\.\d{3})-(\d\.\d{3})um$/.exec(value);
  if (!match) return;
  const low = Number(match[1]),
    high = Number(match[2]);
  if (low >= 0.75 && high <= 5 && low < high) return [low, high];
}

export const Wavelength = Schema.String.check(
  Schema.makeFilter((value) => limits(value) !== undefined || "Choose a wavelength range within 0.750–5.000 µm."),
);

export function wavelengthLimits(value: string): readonly [number, number] {
  const range = limits(value);
  if (!range) throw new Error("Invalid wavelength range.");
  return range;
}

export function wavelengthLabel(value: string) {
  return value.replace("-", "–").replace("um", " µm");
}
