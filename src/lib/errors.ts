import { Schema } from "effect";

export class DataError extends Schema.TaggedError<DataError>()("DataError", {
  message: Schema.String,
  status: Schema.Int,
  retry_at: Schema.optionalKey(Schema.String),
  retry_after_seconds: Schema.optionalKey(Schema.Int),
}) {}
