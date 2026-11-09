import { Schema } from "effect";

import { Image, Pair, Region } from "#/lib/manifest";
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
