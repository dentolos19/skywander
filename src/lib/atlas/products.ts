import { DateTime, Option, Schema } from "effect";

import { RegionState } from "./regions";
import { Uuid } from "./selection";

const Day = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/),
  Schema.makeFilter((value) => {
    const date = DateTime.make(value);
    return Option.isSome(date) && DateTime.formatIsoDate(date.value) === value;
  }),
);
const Channel = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: 101 }),
  Schema.makeFilter((value) => value !== 50 && value !== 51),
);
const Sky = {
  ra: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 360 })),
  dec: Schema.Finite.check(Schema.isBetween({ minimum: -90, maximum: 90 })),
};
const Epoch = Schema.Struct({ start_date: Day, end_date: Day });
const days = (start: string, end: string) =>
  (DateTime.toEpochMillis(DateTime.makeUnsafe(end)) - DateTime.toEpochMillis(DateTime.makeUnsafe(start))) / 86_400_000;

export const CubeInput = Schema.Struct({
  kind: Schema.Literal("cube"),
  ...Sky,
  size_deg: Schema.Finite.check(Schema.isBetween({ minimum: 0.05, maximum: 1 })),
});
export const RgbInput = Schema.Struct({
  kind: Schema.Literal("rgb"),
  cube_id: Uuid,
  red: Channel,
  green: Channel,
  blue: Channel,
});
export const DifferenceInput = Schema.Struct({
  kind: Schema.Literal("difference"),
  ...Sky,
  size_deg: Schema.Finite.check(Schema.isBetween({ minimum: 0.05, maximum: 0.1 })),
  channel: Channel,
  epoch_a: Epoch,
  epoch_b: Epoch,
}).check(
  Schema.makeFilter((value) => {
    const a = days(value.epoch_a.start_date, value.epoch_a.end_date);
    const b = days(value.epoch_b.start_date, value.epoch_b.end_date);
    return (
      (a >= 0 &&
        a <= 30 &&
        b >= 0 &&
        b <= 30 &&
        value.epoch_a.end_date < value.epoch_b.start_date &&
        days(value.epoch_a.start_date, value.epoch_b.end_date) <= 399) ||
      "Choose ordered, non-overlapping epochs of up to 31 days within 400 days."
    );
  }),
);
export const CandidateInput = Schema.Struct({
  kind: Schema.Literal("candidates"),
  request_id: Uuid,
  generation_id: Uuid,
});
export const CandidateResult = Schema.Struct({
  kind: Schema.Literal("candidates"),
  request_id: Uuid,
  generation_id: Uuid,
  run_id: Uuid,
});
export const ProductInput = Schema.Union([CubeInput, RgbInput, DifferenceInput, CandidateInput]);
export type ProductInput = typeof ProductInput.Type;

export const ProductRequest = Schema.Struct({
  id: Uuid,
  parameters: ProductInput,
  state: RegionState,
  counts: Schema.Record(Schema.String, Schema.Finite),
  error: Schema.NullOr(Schema.String),
  created_at: Schema.String,
  updated_at: Schema.String,
  result: Schema.NullOr(Schema.Unknown),
});
export type ProductRequest = typeof ProductRequest.Type;

const ProductRegion = Schema.Struct({
  ra: Schema.Finite,
  dec: Schema.Finite,
  size_deg: Schema.Finite,
  pixel_scale_arcsec: Schema.optionalKey(Schema.Finite),
});
const Wcs = Schema.Record(Schema.String, Schema.Union([Schema.Finite, Schema.String]));
const ImageFields = {
  width: Schema.Int.check(Schema.isGreaterThan(0)),
  height: Schema.Int.check(Schema.isGreaterThan(0)),
  region: ProductRegion,
  wcs: Wcs,
  assets: Schema.Record(Schema.String, Schema.String),
};
const CubeChannel = Schema.Struct({
  index: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 101 })),
  number: Schema.Int,
  detector: Schema.Int,
  subchannel: Schema.Int,
  wavelength_um: Schema.Finite,
  min_um: Schema.Finite,
  max_um: Schema.Finite,
  bandwidth_um: Schema.Finite,
  available: Schema.Boolean,
  coverage: Schema.Finite,
  preview: Schema.NullOr(Schema.String),
  unavailable_reason: Schema.NullOr(Schema.Literals(["blank", "no_data"])),
});
const Exposure = Schema.Struct({
  source: Schema.Struct({
    observed_at: Schema.String,
    observation_id: Schema.Union([Schema.String, Schema.Finite]),
    uri: Schema.String,
    etag: Schema.String,
    discovery_source: Schema.optionalKey(Schema.NullOr(Schema.Literals(["irsa", "index"]))),
    index_complete: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  }),
  candidates: Schema.Int,
  examined: Schema.Int,
  sampled: Schema.Boolean,
});
const EpochCounts = Schema.Struct({
  candidates: Schema.Int,
  examined: Schema.Int,
  prepared: Schema.Int,
  rejected: Schema.optionalKey(Schema.Int),
  rejection_reasons: Schema.optionalKey(Schema.Record(Schema.String, Schema.Int)),
  read_failed: Schema.optionalKey(Schema.Int),
  sampled: Schema.Boolean,
  index_incomplete: Schema.optionalKey(Schema.Boolean),
});
export const EmptyDifferenceResult = Schema.Struct({
  kind: Schema.Literal("difference"),
  available: Schema.Literal(false),
  reason: Schema.String,
  epochs: Schema.Struct({ a: EpochCounts, b: EpochCounts }),
  pair_rejections: Schema.optionalKey(Schema.Record(Schema.String, Schema.Int)),
});
export function discoveryLabel(source: {
  discovery_source?: "irsa" | "index" | null;
  index_complete?: boolean | null;
}) {
  if (source.discovery_source === "irsa") return "Discovered through IRSA.";
  if (source.discovery_source === "index")
    return source.index_complete === true
      ? "Discovered through the complete observation index."
      : "Discovered through an incomplete or unconfirmed observation index.";
  return "Discovery source unknown.";
}
const SourceTile = Schema.Struct({ key: Schema.String, etag: Schema.String, bytes: Schema.Finite });
export const CubeResult = Schema.Struct({
  kind: Schema.Literal("cube"),
  ...ImageFields,
  release: Schema.Literal("dr1"),
  units: Schema.String,
  date_start: Schema.String,
  date_end: Schema.String,
  source_tiles: Schema.Array(SourceTile),
  channels: Schema.Array(CubeChannel).check(
    Schema.makeFilter(
      (channels) =>
        channels.length === 102 &&
        channels.every((channel, index) => channel.index === index && channel.number === index + 1),
    ),
  ),
});
export type CubeResult = typeof CubeResult.Type;
export const RgbResult = Schema.Struct({
  kind: Schema.Literal("rgb"),
  ...ImageFields,
  release: Schema.Literal("dr1"),
  units: Schema.String,
  date_start: Schema.String,
  date_end: Schema.String,
  source_tiles: Schema.Array(SourceTile),
  channels: Schema.Struct({ red: Schema.Int, green: Schema.Int, blue: Schema.Int }),
  coverage: Schema.Finite,
  stretch: Schema.Struct({ method: Schema.String, low: Schema.Finite, high: Schema.Finite }),
});
export const DifferenceResult = Schema.Struct({
  kind: Schema.Literal("difference"),
  available: Schema.Literal(true),
  ...ImageFields,
  display_scale_mjy_sr: Schema.Finite,
  channel: Schema.Struct({
    index: Schema.Int,
    detector: Schema.Int,
    subchannel: Schema.Int,
    center_um: Schema.Finite,
    bounds_um: Schema.Tuple([Schema.Finite, Schema.Finite]),
  }),
  epochs: Schema.Struct({
    a: Exposure,
    b: Exposure,
  }),
  calibrations: Schema.Record(
    Schema.String,
    Schema.Struct({
      channel_key: Schema.String,
      channel_etag: Schema.String,
      spectral_key: Schema.String,
      spectral_etag: Schema.String,
    }),
  ),
  quality: Schema.Struct({
    matched_stars: Schema.Int,
    median_offset_pixels: Schema.Finite,
    scatter_pixels: Schema.Finite,
    median_flux_ratio: Schema.Finite,
    overlap_fraction: Schema.Finite,
  }),
});
export const ImageResult = Schema.Union([CubeResult, RgbResult, DifferenceResult]);
export type ImageResult = typeof ImageResult.Type;

/** Only use assets explicitly published for this immutable product. */
export function productAsset(id: string, result: ImageResult, name: string) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,100}\.(?:png|fits)$/.test(name)) return undefined;
  const expected = `/api/sky/products/${id}/assets/${name}`;
  return result.assets[name] === expected ? expected : undefined;
}

export function productImage(job: ProductRequest, channel?: number) {
  if (job.state !== "ready") return undefined;
  const decoded = Schema.decodeUnknownOption(ImageResult)(job.result);
  if (Option.isNone(decoded)) return undefined;
  const result = decoded.value;
  if (result.kind !== job.parameters.kind) return undefined;
  const wcs = result.wcs;
  const required = ["CRVAL1", "CRVAL2", "CRPIX1", "CRPIX2"];
  if (
    !required.every((key) => typeof wcs[key] === "number") ||
    wcs.CTYPE1 !== "RA---TAN" ||
    wcs.CTYPE2 !== "DEC--TAN" ||
    !(
      (typeof wcs.CDELT1 === "number" && typeof wcs.CDELT2 === "number") ||
      (typeof wcs.CD1_1 === "number" && typeof wcs.CD2_2 === "number")
    )
  )
    return undefined;
  const selected =
    result.kind === "cube"
      ? channel === undefined
        ? result.channels.find((item) => item.available && item.preview)
        : result.channels.find((item) => item.index === channel)
      : undefined;
  if (selected && selected.preview !== `channel-${String(selected.index).padStart(3, "0")}.png`) return undefined;
  const name = result.kind === "cube" ? selected?.preview : result.kind === "rgb" ? "rgb.png" : "difference.png";
  if (!name || (selected && !selected.available)) return undefined;
  const url = productAsset(job.id, result, name);
  if (!url) return undefined;
  return { result, selected, url, wcs: { ...wcs, NAXIS: 2, NAXIS1: result.width, NAXIS2: result.height } };
}
