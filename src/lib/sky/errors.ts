import { Schema } from "effect";

export class SkyDataError extends Schema.TaggedError<SkyDataError>()("SkyDataError", {
  message: Schema.String,
  status: Schema.Int,
}) {}
