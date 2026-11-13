import { Schema } from "effect";

// Keep the existing error discriminant for callers.
export class DataError extends Schema.TaggedError<DataError>()("AtlasDataError", {
  message: Schema.String,
  status: Schema.Int,
  retry_at: Schema.optionalKey(Schema.String),
  retry_after_seconds: Schema.optionalKey(Schema.Int),
}) {}
