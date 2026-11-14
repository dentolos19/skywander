import { Schema } from "effect";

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
});
export type SpectrumPoint = typeof SpectrumPoint.Type;

/** The measurement version the site accepts; keep equal to ENGINE in src-worker/spectrum.py. */
export const SPECTRUM_ENGINE = 4;

export const SpectrumResult = Schema.Struct({
  engine: Schema.optional(Schema.Int),
  covering: Schema.Int,
  points: Schema.Array(SpectrumPoint),
  masked: Schema.optional(Schema.Int),
  failed: Schema.optional(Schema.Int),
  first_error: Schema.optional(Schema.NullOr(Schema.String)),
});
export type SpectrumResult = typeof SpectrumResult.Type;

export const SpectrumQuery = Schema.Struct({
  ra: Schema.FiniteFromString.check(Schema.isBetween({ minimum: 0, maximum: 360 })),
  dec: Schema.FiniteFromString.check(Schema.isBetween({ minimum: -90, maximum: 90 })),
  start: Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/)),
  end: Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/)),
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
export const describeFlags = (flags: readonly string[]) => flags.map((flag) => `${flag}: ${FLAG_MEANINGS[flag] ?? flag}`);

/** Summarises how many exposures carry contamination flags at the source and which ones. */
export function contaminationSummary(points: readonly SpectrumPoint[]) {
  const flagged = points.filter((p) => p.flags_at_source.length > 0);
  const names = [...new Set(flagged.flatMap((p) => p.flags_at_source))].sort();
  return { flagged: flagged.length, total: points.length, names };
}

/** Panel header counts, all against the exposures that cover the position. */
export function spectrumCounts(result: SpectrumResult): string {
  const masked = result.masked ?? 0;
  const failed = result.failed ?? 0;
  return [
    `${result.points.length} usable of ${result.covering} exposures`,
    masked > 0 ? ` (${masked} on saturated or masked pixels)` : "",
    failed > 0 ? ` (${failed} could not be read)` : "",
  ].join("");
}

/** The message shown when no exposure gave a usable reading. */
export function spectrumEmptyMessage(result: SpectrumResult): string {
  const masked = result.masked ?? 0;
  if (masked > 0) {
    const share = masked >= result.covering ? "all of them" : `${masked} of them`;
    return `${result.covering} exposures cover this position, but the source's light falls on saturated or masked pixels in ${share}, so no brightness could be measured. Very bright stars saturate the detector.`;
  }
  if (result.covering > 0 && (result.failed ?? 0) > 0)
    return `${result.covering} exposures cover this position, but none could be read right now${result.first_error ? ` (${result.first_error})` : ""}. Try again shortly.`;
  return "No usable readings at this position for these dates. Try a wider date range.";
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
