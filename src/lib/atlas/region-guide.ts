import { DateTime, Option } from "effect";

import type { RegionInput } from "./regions";

export const MIN_REGION_DEG = 0.05;
export const MAX_REGION_DEG = 1;

/** Names the first field a visitor needs to fix before a region can load, or returns null when all are usable. */
export function regionInputProblem(fields: { ra: string; dec: string; width: string; start: string; end: string }) {
  const number = (text: string) => (text.trim() === "" ? Number.NaN : Number(text));
  const ra = number(fields.ra);
  const dec = number(fields.dec);
  const width = number(fields.width);
  if (!Number.isFinite(ra) || ra < 0 || ra > 360) return "RA must be a number from 0 to 360 degrees.";
  if (!Number.isFinite(dec) || dec < -90 || dec > 90) return "Dec must be a number from −90 to 90 degrees.";
  if (!Number.isFinite(width) || width < MIN_REGION_DEG || width > MAX_REGION_DEG)
    return `Region width must be from ${MIN_REGION_DEG}° to ${MAX_REGION_DEG}°.`;
  const day = /^\d{4}-\d{2}-\d{2}$/;
  if (!day.test(fields.start) || !day.test(fields.end)) return "Choose both a start date and an end date.";
  const days = (Date.parse(fields.end) - Date.parse(fields.start)) / 86_400_000;
  if (!Number.isFinite(days)) return "Choose both a start date and an end date.";
  if (days < 0) return "The end date must be on or after the start date.";
  if (days > 30) return `The dates span ${days + 1} days; choose at most 31.`;
  return null;
}

/** Plain-language message when sending a region request fails before the server answers. */
export function regionSendError(error: unknown) {
  if (error instanceof DOMException && error.name === "TimeoutError")
    return "The site took too long to accept the request. Nothing is wrong with your choices; please try again.";
  if (error instanceof TypeError)
    return "The site could not be reached. Check your connection and try again.";
  return undefined;
}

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
