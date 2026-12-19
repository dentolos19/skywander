import { Schema } from "effect";

import { RegionInput } from "./regions";

/** One exposure's reading at the chosen position. Exposures differ in date, so a spectrum mixes epochs. */
export const SpectrumPoint = Schema.Struct({
  wavelength_um: Schema.Finite,
  bandwidth_um: Schema.Finite,
  flux_jy: Schema.Finite,
  error_jy: Schema.Finite,
  snr: Schema.Finite,
  chi2: Schema.Finite,
  pixels: Schema.Int,
  flags_near: Schema.Array(Schema.String),
  flags_at_source: Schema.Array(Schema.String),
  detector: Schema.String,
  observed_at: Schema.String,
  release: Schema.optional(Schema.Literals(["dr1", "qr3"])),
  source_id: Schema.optional(Schema.String),
});
export type SpectrumPoint = typeof SpectrumPoint.Type;

/** The measurement version the site accepts; keep equal to ENGINE in src/backend/spectrum.py. */
export const SPECTRUM_ENGINE = 9;

export const SpectrumResult = Schema.Struct({
  engine: Schema.optional(Schema.Int),
  index_complete: Schema.optional(Schema.Boolean),
  covering: Schema.Int,
  points: Schema.Array(SpectrumPoint),
  masked: Schema.optional(Schema.Int),
  edge: Schema.optional(Schema.Int),
  failed: Schema.optional(Schema.Int),
  first_error: Schema.optional(Schema.NullOr(Schema.String)),
});
export type SpectrumResult = typeof SpectrumResult.Type;

const SpectrumDay = RegionInput.fields.start_date.check(Schema.makeFilter((date) => date >= "0001-01-01"));

export const SpectrumQuery = Schema.Struct({
  ra: Schema.FiniteFromString.check(Schema.isBetween({ minimum: 0, maximum: 360 })),
  dec: Schema.FiniteFromString.check(Schema.isBetween({ minimum: -90, maximum: 90 })),
  start: SpectrumDay,
  end: SpectrumDay,
});

export const DETECTOR_COLOURS: Record<string, string> = {
  "SPHEREx-D1": "#38bdf8",
  "SPHEREx-D2": "#34d399",
  "SPHEREx-D3": "#a3e635",
  "SPHEREx-D4": "#fbbf24",
  "SPHEREx-D5": "#fb923c",
  "SPHEREx-D6": "#f87171",
};

/** Plain-language meaning of the SPHEREx FLAGS planes that signal contamination (names from the exposure headers). */
export const FLAG_MEANINGS: Record<string, string> = {
  BLOOM: "bright-source bleed (the detector is saturated nearby)",
  HALO: "transient halo around a bright source",
  GHOST: "ghost image of a bright source in this exposure",
  GHOST_FPA: "ghost from a bright source on another detector",
  GHOST_EXT: "ghost from a bright source outside the field",
  STREAK: "streak crossing the pixel",
  SNOWBALL: "snowball artifact",
  CROSSTALK: "electronic crosstalk",
  PERSIST: "persistent charge from an earlier bright source",
  OUTLIER: "pixel flagged as an outlier",
};

/** Names and meanings of contamination flags, for tooltips and summaries. */
export const describeFlags = (flags: readonly string[]) =>
  flags.map((flag) => `${flag}: ${FLAG_MEANINGS[flag] ?? flag}`);

/** Summarises how many exposures carry contamination flags at the source and which ones. */
export function contaminationSummary(points: readonly SpectrumPoint[]) {
  const flagged = points.filter((p) => p.flags_at_source.length > 0);
  const names = [...new Set(flagged.flatMap((p) => p.flags_at_source))].sort();
  return { flagged: flagged.length, total: points.length, names };
}

/** Panel header counts. Every covering exposure is usable, masked, at the detector edge, or unreadable. */
export function spectrumCounts(result: SpectrumResult): string {
  const masked = result.masked ?? 0;
  const edge = result.edge ?? 0;
  const failed = result.failed ?? 0;
  return [
    `${result.points.length} usable of ${result.covering} exposures`,
    masked > 0 ? ` (${masked} on saturated or masked pixels)` : "",
    edge > 0 ? ` (${edge} at the detector edge)` : "",
    failed > 0 ? ` (${failed} could not be read)` : "",
  ].join("");
}

/** Retry incomplete reads instead of caching them. */
export const isCacheableSpectrum = (result: SpectrumResult) =>
  result.index_complete !== false && (result.failed ?? 0) === 0;

/** The message shown when no exposure gave a usable reading. */
export function spectrumEmptyMessage(result: SpectrumResult): string {
  const { covering } = result;
  const masked = result.masked ?? 0;
  const edge = result.edge ?? 0;
  const failed = result.failed ?? 0;
  const also = [
    edge > 0 ? `${edge} ${edge === 1 ? "has" : "have"} the position at the detector edge` : "",
    failed > 0 ? `${failed} could not be read` : "",
  ].filter(Boolean);
  if (masked > 0) {
    const share = masked >= covering ? "all of them" : `${masked} of them`;
    const rest = also.length ? ` (${also.join("; ")})` : "";
    return `${covering} exposures cover this position, but the source's light falls on saturated or masked pixels in ${share}${rest}, so no brightness could be measured. Very bright stars saturate the detector; try a fainter star nearby.`;
  }
  if (covering > 0 && failed > 0) {
    const unreadable =
      edge > 0
        ? `${failed} could not be read and ${edge} ${edge === 1 ? "is" : "are"} at the detector edge`
        : "none could be read from NASA's archive right now";
    return `${covering} exposures cover this position, but ${unreadable}${result.first_error ? ` (${result.first_error})` : ""}. This is not caused by your choice. Try again in a minute.`;
  }
  if (covering > 0 && edge > 0)
    return `${covering} exposures were found here, but the position lies at the edge of the detector in all of them, so no brightness could be measured. Try a wider date range or a slightly different spot.`;
  return "No exposures cover this position for these dates. Try a wider date range or another position.";
}

/** Plain-language error for a failed spectrum request: what happened, whose fault, and what to do next. */
export function spectrumErrorMessage(status: number | "timeout" | "network", detail?: string): string {
  if (status === "timeout")
    return "The spectrum took too long to answer (over five minutes). This is not caused by your choice. Try again, or choose a shorter date range.";
  if (status === "network") return "The site could not be reached. Check your connection and press Plot again.";
  if (status === 400)
    return `${detail ?? "The position or dates are not valid."} Change the dates or choose another region with Change, then press Plot again.`;
  if (status === 429)
    return "The spectrum service is busy with other requests (it runs at most two at once). Nothing is wrong with your choice. Wait about a minute and press Plot again.";
  if (status === 503)
    return (
      detail ??
      "The spectrum service is busy, restarting, or temporarily unavailable. Wait a minute and press Plot again."
    );
  return `The spectrum could not be read right now${detail ? ` (${detail})` : ""}. This is not caused by your choice. Try again in a minute; if it keeps failing, choose a shorter date range.`;
}

/** Flux in millijansky, the unit the chart uses. */
export const mJy = (jy: number) => jy * 1000;

/** Maps points to SVG coordinates inside a width x height plot; the y range covers the error bars. */
export function plotPoints(points: readonly SpectrumPoint[], width: number, height: number) {
  if (points.length === 0) return { x: [0, 1] as const, y: [0, 1] as const, marks: [] };
  const xs = points.map((p) => p.wavelength_um);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const y0 = Math.min(0, ...points.map((p) => mJy(p.flux_jy - p.error_jy)));
  const y1 = Math.max(...points.map((p) => mJy(p.flux_jy + p.error_jy)));
  const spanX = x1 - x0 || 1;
  const spanY = y1 - y0 || 1;
  const toY = (value: number) => height - ((value - y0) / spanY) * height;
  return {
    x: [x0, x1] as const,
    y: [y0, y1] as const,
    marks: points.map((point) => ({
      point,
      cx: ((point.wavelength_um - x0) / spanX) * width,
      cy: toY(mJy(point.flux_jy)),
      top: toY(mJy(point.flux_jy + point.error_jy)),
      bottom: toY(mJy(point.flux_jy - point.error_jy)),
    })),
  };
}

/** Match nearby measured passbands on one detector; wavelengths are approximate WCS-WAVE values. */
export function matchedPoints(points: readonly SpectrumPoint[], anchor: SpectrumPoint) {
  return points.filter(
    (point) =>
      point.detector === anchor.detector &&
      point.bandwidth_um > 0 &&
      anchor.bandwidth_um > 0 &&
      Math.abs(point.wavelength_um - anchor.wavelength_um) <= Math.min(point.bandwidth_um, anchor.bandwidth_um) / 2 &&
      Number.isFinite(Date.parse(point.observed_at)),
  );
}

/** Prefer a passband with observations on more distinct UTC dates. */
export function bestBand(points: readonly SpectrumPoint[]) {
  let best = 0;
  let days = 0;
  points.forEach((point, index) => {
    const count = new Set(matchedPoints(points, point).map((match) => match.observed_at.slice(0, 10))).size;
    if (count > days) {
      best = index;
      days = count;
    }
  });
  return best;
}

/** Plot only measured points, ordered by their actual observation time. */
export function plotTime(points: readonly SpectrumPoint[], width: number, height: number) {
  const valid = points.filter((point) => Number.isFinite(Date.parse(point.observed_at)));
  if (valid.length === 0) return { x: [0, 1] as const, y: [0, 1] as const, marks: [] };
  const times = valid.map((point) => Date.parse(point.observed_at));
  const x0 = Math.min(...times);
  const x1 = Math.max(...times);
  const y0 = Math.min(0, ...valid.map((point) => mJy(point.flux_jy - point.error_jy)));
  const y1 = Math.max(...valid.map((point) => mJy(point.flux_jy + point.error_jy)));
  const toY = (value: number) => height - ((value - y0) / (y1 - y0 || 1)) * height;
  return {
    x: [x0, x1] as const,
    y: [y0, y1] as const,
    marks: [...valid]
      .sort((a, b) => Date.parse(a.observed_at) - Date.parse(b.observed_at))
      .map((point) => ({
        point,
        cx: ((Date.parse(point.observed_at) - x0) / (x1 - x0 || 1)) * width,
        cy: toY(mJy(point.flux_jy)),
        top: toY(mJy(point.flux_jy + point.error_jy)),
        bottom: toY(mJy(point.flux_jy - point.error_jy)),
      })),
  };
}
