import { Schema } from "effect";

export class AtlasDataError extends Schema.TaggedError<AtlasDataError>()("AtlasDataError", {
  message: Schema.String,
  status: Schema.Int,
}) {}
