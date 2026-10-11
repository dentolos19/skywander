import { Schema } from "effect";

import { Image, Pair, Region, Timestamp } from "#/lib/manifest";

import { SkySelection, Uuid } from "./selection";

export type SkySelection = typeof SkySelection.Type;
export const SkyMetadata = Schema.StructWithRest(
  Schema.Struct({
    region: Region,
    image: Image,
    wavelength_um: Schema.Finite,
    bandwidth_um: Schema.Finite,
    ra_range: Pair,
    dec_range: Pair,
    quality: Schema.StructWithRest(
      Schema.Struct({
        registration_shift_pixels: Pair,
        reference_id: Schema.String,
      }),
      [Schema.Record(Schema.String, Schema.Unknown)],
    ),
    display_scale: Pair,
    warnings: Schema.mutable(Schema.Array(Schema.String)),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);
export type SkyMetadata = typeof SkyMetadata.Type;

export const SkyGroup = Schema.Struct({
  region: Schema.String,
  name: Schema.String,
  freq: Schema.String,
  grid: Schema.String,
  count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  order: Schema.Int,
});
export type SkyGroup = typeof SkyGroup.Type;
export const SkyObservation = Schema.Struct({
  id: Uuid,
  observedAt: Timestamp,
  processingVersion: Schema.String,
  wavelengthUm: Schema.Finite,
});
export type SkyObservation = typeof SkyObservation.Type;
export const SkyPage = Schema.Struct({
  observations: Schema.mutable(Schema.Array(SkyObservation)),
  nextCursor: Schema.NullOr(Uuid),
});
export type SkyPage = typeof SkyPage.Type;
