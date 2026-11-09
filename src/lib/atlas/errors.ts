import { Schema } from "effect";

export class AtlasDataError extends Schema.TaggedError<AtlasDataError>()("AtlasDataError", {
  message: Schema.String,
  status: Schema.Int,
  retry_at: Schema.optionalKey(Schema.String),
  retry_after_seconds: Schema.optionalKey(Schema.Int),
}) {}
