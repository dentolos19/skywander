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
