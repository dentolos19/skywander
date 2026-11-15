import { DateTime, Option, Schema } from "effect";

import processing from "../../../src-worker/processing-version.json";
import { COLLECTIONS, type RegionInput, type RegionSelection } from "./regions";

export const MIN_REGION_DEG = 0.05;
export const MAX_REGION_DEG = 1;
export const COVERAGE_LIMIT = 50_000;
const Freq = Schema.Literals(["0.910um", "0.931um"]);
export const RegionCoverage = Schema.Struct({
  dates: Schema.Array(
    Schema.Struct({
      date: Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/)),
      wavelengths: Schema.Array(Schema.Struct({ freq: Freq, photos: Schema.Int.check(Schema.isGreaterThan(0)) })).check(
        Schema.isMinLength(1),
      ),
    }),
  ),
});
export type RegionCoverage = typeof RegionCoverage.Type;

export function observationSelection(
  coverage: RegionCoverage | null,
  preferred: RegionInput["freq"],
  from: string,
  through: string,
) {
  const available = coverage?.dates ?? [];
  const freq = available.some((day) => day.wavelengths.some((band) => band.freq === preferred))
    ? preferred
    : (available[0]?.wavelengths[0]?.freq ?? preferred);
  const dates = available.filter((day) => day.wavelengths.some((band) => band.freq === freq));
  const span =
    from && through
      ? (DateTime.toEpochMillis(DateTime.makeUnsafe(through)) - DateTime.toEpochMillis(DateTime.makeUnsafe(from))) /
        86_400_000
      : -1;
  const within = span >= 0 && span <= 30 ? dates.filter((day) => day.date >= from && day.date <= through) : [];
  const dayMillis = (date: string) => DateTime.toEpochMillis(DateTime.makeUnsafe(date));
  const recent =
    dates.find((day, index) => {
      const previous = dates[index + 1];
      return previous && dayMillis(day.date) - dayMillis(previous.date) <= 30 * 86_400_000;
    }) ?? dates[0];
  const recentDates = recent
    ? dates.filter((day) => day.date <= recent.date && dayMillis(recent.date) - dayMillis(day.date) <= 30 * 86_400_000)
    : [];
  const validStart = dates.some((day) => day.date === from);
  const start = validStart ? from : (within.at(-1)?.date ?? recentDates.at(-1)?.date ?? "");
  const first = start ? DateTime.toEpochMillis(DateTime.makeUnsafe(start)) : 0;
  const ends = dates.filter((day) => {
    const days = (DateTime.toEpochMillis(DateTime.makeUnsafe(day.date)) - first) / 86_400_000;
    return days >= 0 && days <= 30;
  });
  const end =
    ends.find((day) => day.date <= through)?.date ?? (!validStart && !within.length ? (recent?.date ?? start) : start);
  const selected = dates.filter((day) => day.date >= start && day.date <= end);
  const photos = selected.reduce(
    (total, day) => total + (day.wavelengths.find((band) => band.freq === freq)?.photos ?? 0),
    0,
  );
  return { dates, end, ends, freq, photos, selected, start };
}

// shortcut: archive spectral bounds cover whole exposures; read calibrated cutouts here if pixel-level guarantees are needed.
export function coverageQuery(input: RegionSelection) {
  return [
    `SELECT TOP ${COVERAGE_LIMIT + 1} t_min,em_min,em_max FROM ivoa.obscore`,
    `WHERE obs_collection IN (${COLLECTIONS.map((value) => `'${value}'`).join(",")})`,
    "AND energy_bandpassname = 'SPHEREx-D1'",
    `AND INTERSECTS(s_region, CIRCLE('ICRS', ${input.ra}, ${input.dec}, ${(input.size_deg / Math.SQRT2).toFixed(6)})) = 1`,
  ].join(" ");
}

export function parseCoverage(text: string): RegionCoverage {
  if (text.length > 4 * 1024 * 1024) throw new Error("Coverage response is too large.");
  const [header, ...lines] = text.trim().split(/\r?\n/);
  if (header !== "t_min,em_min,em_max" || lines.length > COVERAGE_LIMIT)
    throw new Error("Coverage response is invalid or incomplete. Try a smaller region.");
  const row = Schema.Tuple([Schema.FiniteFromString, Schema.FiniteFromString, Schema.FiniteFromString]);
  const dates = new Map<string, Map<RegionInput["freq"], number>>();
  for (const line of lines) {
    const [day, low, high] = Schema.decodeUnknownSync(row)(line.split(","));
    if (low <= 0 || high < low) throw new Error("Invalid spectral range.");
    const date = DateTime.formatIsoDateUtc(DateTime.makeUnsafe((Math.floor(day) - 40587) * 86400000));
    const bands = dates.get(date) ?? new Map<RegionInput["freq"], number>();
    for (const freq of Object.keys(processing.wavelengths) as RegionInput["freq"][]) {
      const [min, max] = processing.wavelengths[freq];
      if (low <= max * 1e-6 && high >= min * 1e-6) bands.set(freq, (bands.get(freq) ?? 0) + 1);
    }
    if (bands.size) dates.set(date, bands);
  }
  return {
    dates: [...dates]
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([date, bands]) => ({
        date,
        wavelengths: [...bands].map(([freq, photos]) => ({ freq, photos })),
      })),
  };
}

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
  if (error instanceof TypeError) return "The site could not be reached. Check your connection and try again.";
  return undefined;
}

/** Local timing estimate: low = N x 6 s, high = N x 12 s + 60 s, in whole minutes. */
export function estimateMinutes(photos: number) {
  return { low: Math.max(1, Math.ceil((photos * 6) / 60)), high: Math.ceil((photos * 12 + 60) / 60) };
}

export function estimateText(photos: number) {
  if (photos === 0) return "No matching DR1/QR3 detector 1 records were found for these dates.";
  const { low, high } = estimateMinutes(photos);
  const noun = photos === 1 ? "record" : "records";
  return `About ${photos} DR1/QR3 detector 1 ${noun} ${photos === 1 ? "matches" : "match"}; usable images may differ. Estimated time: ${low}–${high} minutes.`;
}

const mjd = (day: string, offsetDays = 0) =>
  DateTime.toEpochMillis(DateTime.makeUnsafe(day)) / 86_400_000 + 40_587 + offsetDays;

/** Detector-1 footprints in all four DR1/QR3 collections that intersect the region's enclosing circle. */
export function photoCountQuery(input: RegionInput) {
  const radius = input.size_deg / Math.SQRT2;
  return [
    "SELECT COUNT(*) AS n FROM ivoa.obscore",
    `WHERE obs_collection IN (${COLLECTIONS.map((value) => `'${value}'`).join(",")})`,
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
