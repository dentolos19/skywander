import { Effect, Schema, SchemaGetter } from "effect";

import { AtlasDataError } from "./errors";

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const Uuid = Schema.String.check(Schema.isPattern(UUID_PATTERN));
const Name = Schema.String.check(Schema.isPattern(/^[\w.-]{1,64}$/));
export const AtlasSelection = Schema.Struct({
  region: Schema.optional(Name),
  freq: Schema.optional(Name),
  grid: Schema.optional(Name),
  frameA: Schema.optional(Uuid),
  frameB: Schema.optional(Uuid),
}).check(
  Schema.makeFilter(
    (selection) =>
      (Boolean(selection.frameA) === Boolean(selection.frameB) &&
        (!selection.frameA || selection.frameA !== selection.frameB)) ||
      "Choose two different observations.",
  ),
);

// Empty URL parameters have always represented an omitted selection.
const SelectionInput = Schema.Record(Schema.String, Schema.Unknown).pipe(
  Schema.decodeTo(AtlasSelection, {
    decode: SchemaGetter.transform((input) =>
      Object.fromEntries(Object.entries(input).filter(([, value]) => value !== "" && value !== undefined)),
    ),
    encode: SchemaGetter.transform((selection) => selection),
  }),
);
export const decodeSelection = (value: unknown) =>
  Schema.decodeUnknownEffect(SelectionInput)(value).pipe(
    Effect.mapError(() => new AtlasDataError({ message: "Invalid atlas selection.", status: 400 })),
  );
export const parseSelection = Schema.decodeUnknownSync(SelectionInput);
