import { DateTime, Effect, Schema, SchemaGetter } from "effect";

import { Image, Pair, Region, Timestamp } from "#/lib/manifest";

import { AtlasDataError } from "./errors";
import { Uuid } from "./selection";

// Moving-object regions publish a few dozen exposures per visit; larger groups are truncated with a warning.
export const MAX_TRACK_FRAMES = 100;
// The median background needs enough exposures at a pixel to exclude an object that passes through it.
export const MEDIAN_MIN_SAMPLES = 3;
export const PREDICTION_NOTE = "Positions are JPL predictions for each exposure time, not SPHEREx detections.";
// Close-ups span 32 output pixels, about 3.3 arcminutes at 6.2 arcseconds per pixel.
export const CUTOUT_SIZE = 32;
// A before/after reference must have observed nearly all of the same patch.
export const REFERENCE_MIN_VALID = 0.9;

const Name = Schema.String.check(Schema.isPattern(/^[\w.-]{1,64}$/));
const Fraction = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }));

export const KnownObject = Schema.Struct({
  name: Schema.String,
  ra: Schema.Finite,
  dec: Schema.Finite,
  x: Schema.Finite,
  y: Schema.Finite,
  vmag: Schema.Finite,
  ra_rate_arcsec_h: Schema.NullOr(Schema.Finite),
  dec_rate_arcsec_h: Schema.NullOr(Schema.Finite),
  covered: Schema.Boolean,
});
export type KnownObject = typeof KnownObject.Type;

export const KnownObjects = Schema.Struct({
  source: Schema.String,
  observer: Schema.Literals(["spacecraft", "geocenter"]),
  predicted_at: Timestamp,
  vmag_limit: Schema.Finite,
  objects: Schema.mutable(Schema.Array(KnownObject)),
});

export const TrackFrame = Schema.Struct({
  id: Uuid,
  source_id: Schema.String,
  obs_date: Timestamp,
  predicted_at: Timestamp,
  observer: KnownObjects.fields.observer,
  wavelength_um: Schema.Finite,
  bandwidth_um: Schema.Finite,
  release_version: Schema.String,
  preview_url: Schema.String,
  source_url: Schema.String.check(Schema.isPattern(/^https:\/\/irsa\.ipac\.caltech\.edu\//)),
  valid_fraction: Fraction,
  registration_offset_pixels: Schema.NullOr(Schema.Finite),
  quality_flags: Schema.mutable(Schema.Array(Schema.String)),
  known_objects: Schema.mutable(Schema.Array(KnownObject)),
});
export type TrackFrame = typeof TrackFrame.Type;

export const Track = Schema.Struct({
  version: Schema.Literal("1"),
  region: Region,
  freq: Schema.String,
  grid: Schema.String,
  image: Image,
  display_scale: Pair,
  source: Schema.String,
  vmag_limit: Schema.Finite,
  frames: Schema.mutable(Schema.Array(TrackFrame)).check(
    Schema.isMinLength(1),
    Schema.makeFilter((frames) => new Set(frames.map((frame) => frame.id)).size === frames.length),
  ),
  warnings: Schema.mutable(Schema.Array(Schema.String)),
});
export type Track = typeof Track.Type;

export const TrackSummary = Schema.Struct({
  region: Schema.String,
  name: Schema.String,
  freq: Schema.String,
  grid: Schema.String,
  count: Schema.Int.check(Schema.isGreaterThan(0)),
  first_observed_at: Timestamp,
  last_observed_at: Timestamp,
  ra: Schema.Finite,
  dec: Schema.Finite,
  size_deg: Schema.Finite.check(Schema.isGreaterThan(0)),
});
export type TrackSummary = typeof TrackSummary.Type;

/** Query string that selects one moving-object group in `/track` and `/api/sky/track`. */
export function trackQuery(entry: { region: string; freq: string; grid: string }) {
  return new URLSearchParams({ region: entry.region, freq: entry.freq, grid: entry.grid }).toString();
}

export const TrackSelection = Schema.Struct({
  region: Schema.optional(Name),
  freq: Schema.optional(Name),
  grid: Schema.optional(Name),
});
export type TrackSelection = typeof TrackSelection.Type;

// Empty URL parameters represent an omitted selection, as in observation links.
const SelectionInput = Schema.Record(Schema.String, Schema.Unknown).pipe(
  Schema.decodeTo(TrackSelection, {
    decode: SchemaGetter.transform((input) =>
      Object.fromEntries(Object.entries(input).filter(([, value]) => value !== "" && value !== undefined)),
    ),
    encode: SchemaGetter.transform((selection) => selection),
  }),
);
const SearchInput = Schema.Record(Schema.String, Schema.Unknown).pipe(
  Schema.decodeTo(Schema.Struct({ ...TrackSelection.fields, frame: Schema.optional(Uuid) }), {
    decode: SchemaGetter.transform((input) =>
      Object.fromEntries(Object.entries(input).filter(([, value]) => value !== "" && value !== undefined)),
    ),
    encode: SchemaGetter.transform((search) => search),
  }),
);
export const parseTrackSearch = Schema.decodeUnknownSync(SearchInput);
export const parseTrackSelection = Schema.decodeUnknownSync(SelectionInput);
export const decodeTrackSelection = (value: unknown) =>
  Schema.decodeUnknownEffect(SelectionInput)(value).pipe(
    Effect.mapError(() => new AtlasDataError({ message: "Invalid moving-object selection.", status: 400 })),
  );

export type TrackPoint = { frame: number; x: number; y: number; ra: number; dec: number; covered: boolean };
export type TrackPath = { name: string; vmag: number; covered: number; points: TrackPoint[] };

/** Group each known object's per-frame predictions into one path, brightest object first. */
export function trackPaths(frames: readonly TrackFrame[]): TrackPath[] {
  const paths = new Map<string, TrackPath>();
  frames.forEach((frame, index) => {
    for (const object of frame.known_objects) {
      const path = paths.get(object.name) ?? { name: object.name, vmag: object.vmag, covered: 0, points: [] };
      path.vmag = Math.min(path.vmag, object.vmag);
      path.covered += object.covered ? 1 : 0;
      path.points.push({
        frame: index,
        x: object.x,
        y: object.y,
        ra: object.ra,
        dec: object.dec,
        covered: object.covered,
      });
      paths.set(object.name, path);
    }
  });
  return [...paths.values()].sort((a, b) => a.vmag - b.vmag || a.name.localeCompare(b.name));
}

/** Convert a lower-left-origin output pixel to the preview's top-left SVG coordinates at the pixel center. */
export function previewPoint(image: { height: number }, point: { x: number; y: number }) {
  return { x: point.x + 0.5, y: image.height - (point.y + 0.5) };
}

/** Convert a lower-left-origin output pixel to ICRS degrees through the grid's TAN projection. */
export function pixelToWorld(image: Track["image"], x: number, y: number) {
  const rad = Math.PI / 180;
  const xi = (x + 1 - image.crpix[0]) * image.cdelt[0] * rad;
  const eta = (y + 1 - image.crpix[1]) * image.cdelt[1] * rad;
  const origin = image.crval[1] * rad;
  const denominator = Math.cos(origin) - eta * Math.sin(origin);
  const ra = image.crval[0] + Math.atan2(xi, denominator) / rad;
  const dec = Math.atan2(Math.sin(origin) + eta * Math.cos(origin), Math.hypot(xi, denominator)) / rad;
  return { ra: ((ra % 360) + 360) % 360, dec };
}

/** Fraction of RGBA pixels with any opacity, such as a close-up crop's observed area. */
export function validFraction(pixels: Uint8ClampedArray) {
  let valid = 0;
  for (let offset = 3; offset < pixels.length; offset += 4) if (pixels[offset] > 0) valid++;
  return pixels.length ? valid / (pixels.length / 4) : 0;
}

export type ReferenceCandidate = { frame: number; time: number; valid: number; distance: number | null };

/**
 * The other frame nearest in time that observed the same sky patch while the object was outside it, so the
 * patch shows the background the object passed over. A null distance means the object was outside that frame.
 */
export function referenceFrame(
  candidates: readonly ReferenceCandidate[],
  current: { frame: number; time: number },
  size = CUTOUT_SIZE,
) {
  return candidates
    .filter(
      (entry) =>
        entry.frame !== current.frame &&
        entry.valid >= REFERENCE_MIN_VALID &&
        (entry.distance === null || entry.distance > size),
    )
    .sort((a, b) => Math.abs(a.time - current.time) - Math.abs(b.time - current.time) || a.frame - b.frame)[0];
}

/** Great-circle separation in degrees. */
export function separation(a: { ra: number; dec: number }, b: { ra: number; dec: number }) {
  const rad = Math.PI / 180;
  const haversine =
    Math.sin(((b.dec - a.dec) * rad) / 2) ** 2 +
    Math.cos(a.dec * rad) * Math.cos(b.dec * rad) * Math.sin(((b.ra - a.ra) * rad) / 2) ** 2;
  return (2 * Math.asin(Math.min(1, Math.sqrt(haversine)))) / rad;
}

export const millis = (value: string) => DateTime.toEpochMillis(DateTime.makeUnsafe(value));

/** Predicted travel between the first and last frames that contain the object. */
export function pathMotion(path: TrackPath, frames: readonly TrackFrame[]) {
  const first = path.points[0],
    last = path.points[path.points.length - 1];
  if (!first || !last || first === last) return null;
  const hours = (millis(frames[last.frame].predicted_at) - millis(frames[first.frame].predicted_at)) / 3_600_000;
  return { arcmin: separation(first, last) * 60, hours };
}

export function elapsedLabel(from: string, to: string) {
  const minutes = Math.round((millis(to) - millis(from)) / 60_000);
  const days = Math.floor(minutes / 1440),
    hours = Math.floor((minutes % 1440) / 60),
    rest = minutes % 60;
  return [days && `${days} d`, (days || hours) && `${hours} h`, `${rest} min`].filter(Boolean).join(" ");
}

/** JPL's lookup accepts a number, a provisional designation, or a comet designation without its name. */
export function sbdbUrl(name: string) {
  const numbered = /^(\d+)\s/.exec(name)?.[1];
  const provisional = /^\(([^)]+)\)$/.exec(name.trim())?.[1];
  const query = numbered ?? provisional ?? name.replace(/\s*\([^)]*\)\s*$/, "").trim();
  return `https://ssd.jpl.nasa.gov/tools/sbdb_lookup.html#/?sstr=${encodeURIComponent(query)}`;
}

/**
 * Per-pixel median of each frame's gray channel where it holds valid data, from RGBA preview pixels.
 * Pixels observed in fewer than MEDIAN_MIN_SAMPLES frames stay invalid (alpha 0) so they are never filled.
 */
export function medianBackground(frames: readonly Uint8ClampedArray[]) {
  const size = frames[0]?.length ?? 0;
  const median = new Uint8ClampedArray(size);
  const samples = new Uint8Array(frames.length);
  for (let offset = 0; offset < size; offset += 4) {
    let count = 0;
    for (const pixels of frames) if (pixels[offset + 3] > 0) samples[count++] = pixels[offset];
    if (count < MEDIAN_MIN_SAMPLES) continue;
    const sorted = samples.subarray(0, count).sort();
    const middle = count >> 1;
    const value = count % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
    median[offset] = median[offset + 1] = median[offset + 2] = value;
    median[offset + 3] = 255;
  }
  return median;
}

/** Brightness above the median background, shown on black; static sky cancels and holes stay transparent. */
export function differenceImage(frame: Uint8ClampedArray, median: Uint8ClampedArray, gain = 2) {
  const output = new Uint8ClampedArray(frame.length);
  for (let offset = 0; offset < frame.length; offset += 4) {
    if (frame[offset + 3] === 0 || median[offset + 3] === 0) continue;
    const value = Math.max(0, frame[offset] - median[offset]) * gain;
    output[offset] = output[offset + 1] = output[offset + 2] = value;
    output[offset + 3] = 255;
  }
  return output;
}
