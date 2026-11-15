import { Schema } from "effect";

import { Timestamp } from "#/lib/manifest";

import { Uuid } from "./selection";

const Exposure = Schema.Struct({
  observation_id: Schema.String,
  t: Timestamp,
  coverage: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
  wavelength_min_um: Schema.NullOr(Schema.Finite),
  wavelength_max_um: Schema.NullOr(Schema.Finite),
});

export const ExposureSequence = Schema.Union([
  Schema.Struct({ available: Schema.Literal(false), generation: Uuid }),
  Schema.Struct({
    available: Schema.Literal(true),
    generation: Uuid,
    width: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 640 })),
    height: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 640 })),
    frames_total: Schema.Int.check(Schema.isGreaterThan(0)),
    frames_available: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
    frames_examined: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
    frames: Schema.mutable(Schema.Array(Exposure).check(Schema.isMinLength(1), Schema.isMaxLength(12))),
  }).check(
    Schema.makeFilter(
      (value) =>
        value.frames_total >= value.frames.length &&
        (value.frames_available === undefined || value.frames_available >= value.frames_total) &&
        (value.frames_examined === undefined || value.frames_examined >= value.frames_total) &&
        (value.frames_available === undefined ||
          value.frames_examined === undefined ||
          value.frames_available >= value.frames_examined),
    ),
  ),
]);
export type ExposureSequence = typeof ExposureSequence.Type;
