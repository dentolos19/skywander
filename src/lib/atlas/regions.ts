import { DateTime, Schema } from "effect";

import processing from "../../backend/processing-version.json";
import { targetName } from "./benchmarks";
import { SnapshotSummary } from "./map";
import { Day, Uuid } from "./schemas";
import { Wavelength } from "./wavelengths";

export const PROCESSING_VERSION = processing.version;
const COLLECTIONS = processing.collections;

const Coordinates = {
  ra: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 360 })),
  dec: Schema.Finite.check(Schema.isBetween({ minimum: -90, maximum: 90 })),
  size_deg: Schema.Finite.check(Schema.isBetween({ minimum: 0.05, maximum: 1 })),
};

export const RegionSelection = Schema.Struct(Coordinates);
export type RegionSelection = typeof RegionSelection.Type;

export const RegionInput = Schema.Struct({
  ...Coordinates,
  start_date: Day,
  end_date: Day,
  freq: Wavelength,
}).check(
  Schema.makeFilter((value) => {
    const days =
      (DateTime.toEpochMillis(DateTime.makeUnsafe(value.end_date)) -
        DateTime.toEpochMillis(DateTime.makeUnsafe(value.start_date))) /
      86_400_000;
    return (days >= 0 && days <= 30) || "Select at most 31 UTC days.";
  }),
);
export type RegionInput = typeof RegionInput.Type;

export const RegionParameters = Schema.Struct({
  ...RegionInput.fields,
  collection: Schema.Literal("spherex_dr1_qr3"),
  pixel_scale_arcsec: Schema.Literal(6.2),
  processing_version: Schema.String,
});
export type RegionParameters = typeof RegionParameters.Type;

export function regionParameters(input: RegionInput): RegionParameters {
  return {
    ra: input.ra === 360 ? 0 : input.ra || 0,
    dec: input.dec || 0,
    size_deg: input.size_deg,
    start_date: input.start_date,
    end_date: input.end_date,
    freq: input.freq,
    collection: "spherex_dr1_qr3",
    pixel_scale_arcsec: 6.2,
    processing_version: PROCESSING_VERSION,
  };
}

export function regionRequestKey(input: RegionInput) {
  const { processing_version, ...parameters } = regionParameters(input);
  return JSON.stringify({
    ...parameters,
    collections: COLLECTIONS,
    processing_version,
  });
}

const RegionGeometry = Schema.Struct({
  ...Coordinates,
  pixel_scale_arcsec: Schema.Literal(6.2),
  footprint: Schema.mutable(Schema.Array(Schema.mutable(Schema.Tuple([Schema.Finite, Schema.Finite])))),
});
type RegionGeometry = typeof RegionGeometry.Type;

const ACTIVE_STATES = ["queued", "discovering", "reading", "processing", "publishing"] as const;
const STOPPED_STATES = ["failed", "limited", "canceled"] as const;
export const RegionState = Schema.Literals([...ACTIVE_STATES, "ready", "empty", ...STOPPED_STATES]);
type RegionState = typeof RegionState.Type;

/** The request still waits for or uses a container. */
export const isActive = (state: RegionState) => ACTIVE_STATES.some((value) => value === state);

/** The request ended without a result, so it can be retried. */
export const isStopped = (state: RegionState) => STOPPED_STATES.some((value) => value === state);

export const STATE_LABELS: Record<RegionState, string> = {
  queued: "Queued",
  discovering: "Finding Observations",
  reading: "Reading Source Data",
  processing: "Processing Images",
  publishing: "Publishing Images",
  ready: "Ready",
  empty: "No Usable Imagery",
  failed: "Could Not Load Region",
  limited: "Work Limit Reached",
  canceled: "Canceled",
};

export const RegionRequest = Schema.Struct({
  id: Uuid,
  region_id: Uuid,
  parameters: RegionParameters,
  state: RegionState,
  counts: Schema.Record(Schema.String, Schema.Finite),
  error: Schema.NullOr(Schema.String),
  created_at: Schema.String,
  updated_at: Schema.String,
  published_generation_id: Schema.NullOr(Uuid),
  snapshots: Schema.mutable(Schema.Array(SnapshotSummary)),
});
export type RegionRequest = typeof RegionRequest.Type;

export const ExactRegion = Schema.Struct({ region: Schema.NullOr(RegionRequest) });

export const CachedRegion = Schema.Struct({
  id: Uuid,
  request_id: Uuid,
  geometry: RegionGeometry,
  parameters: RegionParameters,
  state: RegionState,
  created_at: Schema.String,
  published_at: Schema.String,
  snapshots: Schema.mutable(Schema.Array(SnapshotSummary)),
});
export type CachedRegion = typeof CachedRegion.Type;
export const CachedRegionResults = Schema.Struct({
  cached: Schema.Literal(true),
  regions: Schema.mutable(Schema.Array(CachedRegion)),
  has_more: Schema.Boolean,
});
export type CachedRegionResults = typeof CachedRegionResults.Type;
export const CachedRegions = Schema.Struct({
  regions: Schema.mutable(Schema.Array(CachedRegion)),
  processing: Schema.mutable(Schema.Array(RegionRequest)),
  failed: Schema.mutable(Schema.Array(RegionRequest)),
  next_cursor: Schema.NullOr(Schema.String),
});
export type CachedRegions = typeof CachedRegions.Type;

/** Finished regions worth opening first: named targets before bare coordinates, then those with the most dates. */
export function readyRegions(regions: readonly CachedRegion[], limit = 3) {
  const seen = new Set<string>();
  return regions
    .filter(({ snapshots }) => snapshots.length > 0)
    .sort(
      (left, right) =>
        Number(Boolean(targetName(right.parameters))) - Number(Boolean(targetName(left.parameters))) ||
        right.snapshots.length - left.snapshots.length,
    )
    .filter(({ parameters }) => {
      const place = targetName(parameters) ?? `${parameters.ra},${parameters.dec}`;
      return !seen.has(place) && seen.add(place);
    })
    .slice(0, limit);
}

export const RegionEvidence = Schema.Struct({
  source_id: Schema.optionalKey(Schema.String),
  processing_version: Schema.optionalKey(Schema.String),
  observed_at: Schema.optionalKey(Schema.String),
  detector: Schema.optionalKey(Schema.String),
  footprint: Schema.optionalKey(Schema.NullOr(Schema.String.check(Schema.isMaxLength(8192)))),
  collections: Schema.optionalKey(Schema.mutable(Schema.Array(Schema.Literals(COLLECTIONS)))),
  source_url: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^https:\/\/irsa\.ipac\.caltech\.edu\//))),
  status: Schema.optionalKey(Schema.String),
  reason: Schema.optionalKey(Schema.NullOr(Schema.String)),
  wavelength_range_um: Schema.optionalKey(Schema.mutable(Schema.Array(Schema.Finite))),
  bandwidth_range_um: Schema.optionalKey(Schema.mutable(Schema.Array(Schema.Finite))),
});

export function regionHalfWidth(sizeDeg: number) {
  const pixels = sizeDeg / (6.2 / 3600);
  const whole = Math.floor(pixels);
  const side = whole + (pixels - whole > 0.5 || (pixels - whole === 0.5 && whole % 2 === 1) ? 1 : 0);
  return (side * 6.2) / 7200;
}

export function regionFootprint(ra: number, dec: number, sizeDeg: number): [number, number][] {
  const rad = Math.PI / 180;
  const longitude = ra * rad;
  const latitude = dec * rad;
  const half = regionHalfWidth(sizeDeg) * rad;
  const center = [
    Math.cos(latitude) * Math.cos(longitude),
    Math.cos(latitude) * Math.sin(longitude),
    Math.sin(latitude),
  ];
  const east = [-Math.sin(longitude), Math.cos(longitude), 0];
  const north = [
    -Math.sin(latitude) * Math.cos(longitude),
    -Math.sin(latitude) * Math.sin(longitude),
    Math.cos(latitude),
  ];
  return [
    [-half, -half],
    [-half, half],
    [half, half],
    [half, -half],
  ].map(([x, y]) => {
    const v = center.map((component, i) => component + x * east[i] + y * north[i]);
    return [(Math.atan2(v[1], v[0]) / rad + 360) % 360, Math.atan2(v[2], Math.hypot(v[0], v[1])) / rad];
  });
}
