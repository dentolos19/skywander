import { DateTime, Option, Schema } from "effect";

export const Pair = Schema.mutable(Schema.Tuple([Schema.Finite, Schema.Finite]));
export const Timestamp = Schema.String.check(Schema.makeFilter((value) => Option.isSome(DateTime.make(value))));
export const Region = Schema.Struct({
  name: Schema.String,
  ra: Schema.Finite,
  dec: Schema.Finite,
  id: Schema.optionalKey(Schema.String),
  order: Schema.optionalKey(Schema.Finite),
  size_deg: Schema.optionalKey(Schema.Finite),
  pixel_scale_arcsec: Schema.optionalKey(Schema.Finite),
});
export type Region = typeof Region.Type;

export const Image = Schema.Struct({
  width: Schema.Int.check(Schema.isGreaterThan(0)),
  height: Schema.Int.check(Schema.isGreaterThan(0)),
  crpix: Pair,
  crval: Pair,
  cdelt: Pair,
  projection: Schema.Literal("TAN"),
  origin: Schema.Literal("lower"),
});

export const Frame = Schema.Struct({
  id: Schema.String.check(Schema.isPattern(/^[\w.-]+$/)),
  obs_date: Timestamp,
  wavelength_um: Schema.NullOr(Schema.Finite),
  bandwidth_um: Schema.NullOr(Schema.Finite),
  release_version: Schema.String,
  preview_url: Schema.String,
  source_url: Schema.String.check(Schema.isPattern(/^https:\/\/irsa\.ipac\.caltech\.edu\//)),
  quality_flags: Schema.mutable(Schema.Array(Schema.String)),
  ra_range: Pair,
  dec_range: Pair,
});
export type Frame = typeof Frame.Type;

export const Candidate = Schema.Struct({ ra: Schema.Finite, dec: Schema.Finite, evidence: Schema.String });
export type Candidate = typeof Candidate.Type;

export const Comparison = Schema.Struct({
  status: Schema.Literals(["valid", "invalid"]),
  warnings: Schema.mutable(Schema.Array(Schema.String)),
  candidates: Schema.mutable(Schema.Array(Candidate)),
  wcs_overlap_ok: Schema.Boolean,
  suitable: Schema.Boolean,
  registration_offset_arcsec: Schema.NullOr(Schema.Finite),
  rejection_reason: Schema.NullOr(Schema.String),
});
export type Comparison = typeof Comparison.Type;

export const Manifest = Schema.Struct({
  version: Schema.Literal("1"),
  region: Region,
  frames: Schema.mutable(Schema.Array(Frame)).check(
    Schema.isMinLength(2),
    Schema.makeFilter((frames) => new Set(frames.map((frame) => frame.id)).size === frames.length),
  ),
  comparison: Comparison,
  image: Schema.optionalKey(Schema.NullOr(Image)),
});
export type Manifest = typeof Manifest.Type;
