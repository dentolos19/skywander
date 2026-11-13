import { DateTime, Option } from "effect";

import type { RegionInput } from "./regions";

export const MIN_REGION_DEG = 0.05;
export const MAX_REGION_DEG = 1;

/** Local timing estimate: low = N x 6 s, high = N x 12 s + 60 s, in whole minutes. */
export function estimateMinutes(photos: number) {
  return { low: Math.max(1, Math.ceil((photos * 6) / 60)), high: Math.ceil((photos * 12 + 60) / 60) };
}

export function estimateText(photos: number) {
  if (photos === 0) return "No matching QR3 detector 1 records were found for these dates.";
  const { low, high } = estimateMinutes(photos);
  const noun = photos === 1 ? "record" : "records";
  return `About ${photos} QR3 detector 1 ${noun} match; usable images may differ. Estimated time: ${low}–${high} minutes.`;
}

const mjd = (day: string, offsetDays = 0) =>
  DateTime.toEpochMillis(DateTime.makeUnsafe(day)) / 86_400_000 + 40_587 + offsetDays;

/** Detector-1 footprints in both QR3 collections that intersect the region's enclosing circle. */
export function photoCountQuery(input: RegionInput) {
  const radius = input.size_deg / Math.SQRT2;
  return [
    "SELECT COUNT(*) AS n FROM ivoa.obscore",
    "WHERE obs_collection IN ('spherex_qr3','spherex_qr3_deep')",
    "AND energy_bandpassname = 'SPHEREx-D1'",
    `AND t_min >= ${mjd(input.start_date)} AND t_min < ${mjd(input.end_date, 1)}`,
    `AND INTERSECTS(s_region, CIRCLE('ICRS', ${input.ra}, ${input.dec}, ${radius.toFixed(6)})) = 1`,
  ].join(" ");
}

/** Turns the map view into a region request, or says why it cannot. */
export function regionFromView(center: readonly [number, number], fovDeg: number) {
  if (!Number.isFinite(fovDeg) || fovDeg > MAX_REGION_DEG) {
    return { ok: false as const, message: `Zoom in to load SPHEREx (max ${MAX_REGION_DEG}°).` };
  }
  const [ra, dec] = center;
  return {
    ok: true as const,
    ra: round(((ra % 360) + 360) % 360, 5),
    dec: round(dec, 5),
    width: round(Math.min(MAX_REGION_DEG, Math.max(MIN_REGION_DEG, fovDeg)), 2),
  };
}

const round = (value: number, digits: number) => Number(value.toFixed(digits));

const NUMBER = String.raw`[+-]?\d+(?:\.\d+)?`;
const SEPARATED = String.raw`(\+?\d+)[h:\s]\s*(\d+)[m:\s]\s*(\d+(?:\.\d+)?)s?`;
const SEPARATED_DEC = String.raw`([+-]?)(\d+)[d°:\s]\s*(\d+)['m:\s]\s*(\d+(?:\.\d+)?)(?:"|s|'')?`;

/**
 * Parses "RA Dec" text as decimal degrees or sexagesimal (RA in hours).
 * Returns Option.none when the text is not coordinates, so callers can try a name lookup.
 */
export function parseCoordinates(text: string): Option.Option<{ ra: number; dec: number }> {
  const value = text.trim().replace(/\s*,\s*/g, " ");
  const decimal = new RegExp(String.raw`^(${NUMBER})\s+(${NUMBER})$`).exec(value);
  if (decimal) return checked(Number(decimal[1]), Number(decimal[2]));
  const sexagesimal = new RegExp(String.raw`^${SEPARATED}\s+${SEPARATED_DEC}$`, "i").exec(value);
  if (!sexagesimal) return Option.none();
  const [, h, m, s, sign, d, dm, ds] = sexagesimal;
  if (Number(m) >= 60 || Number(s) >= 60 || Number(dm) >= 60 || Number(ds) >= 60) return Option.none();
  const ra = (Number(h) + Number(m) / 60 + Number(s) / 3600) * 15;
  const dec = (sign === "-" ? -1 : 1) * (Number(d) + Number(dm) / 60 + Number(ds) / 3600);
  return checked(ra, dec);
}

const checked = (ra: number, dec: number) =>
  ra >= 0 && ra <= 360 && dec >= -90 && dec <= 90 ? Option.some({ ra: ra % 360, dec }) : Option.none();
