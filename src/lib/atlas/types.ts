import { Schema } from "effect";

import { Image, Pair, Region, Timestamp } from "#/lib/manifest";

import { AtlasSelection, Uuid } from "./selection";

export type AtlasSelection = typeof AtlasSelection.Type;
export const AtlasMetadata = Schema.StructWithRest(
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
export type AtlasMetadata = typeof AtlasMetadata.Type;

export const AtlasGroup = Schema.Struct({
  region: Schema.String,
  name: Schema.String,
  freq: Schema.String,
  grid: Schema.String,
  count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  order: Schema.Int,
});
export type AtlasGroup = typeof AtlasGroup.Type;
export const AtlasObservation = Schema.Struct({
  id: Uuid,
  observedAt: Timestamp,
  processingVersion: Schema.String,
  wavelengthUm: Schema.Finite,
});
export type AtlasObservation = typeof AtlasObservation.Type;
export const AtlasPage = Schema.Struct({
  observations: Schema.mutable(Schema.Array(AtlasObservation)),
  nextCursor: Schema.NullOr(Uuid),
});
export type AtlasPage = typeof AtlasPage.Type;
