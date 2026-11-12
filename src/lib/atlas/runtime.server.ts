import { Cause, Effect, Layer, ManagedRuntime } from "effect";

import { Database } from "#/lib/database/database.server";

import { AtlasDataError } from "./errors";
import { AtlasStorage } from "./manifest.server";

export const atlasRuntime = ManagedRuntime.make(Layer.mergeAll(Database.layer, AtlasStorage.layer));

export function atlasErrorResponse(error: AtlasDataError) {
  return Response.json(
    { error: error.message, ...(error.retry_at ? { retry_at: error.retry_at } : {}) },
    {
      status: error.status,
      headers: {
        "Cache-Control": "no-store",
        ...(error.retry_after_seconds !== undefined ? { "Retry-After": String(error.retry_after_seconds) } : {}),
      },
    },
  );
}

export function runResponse(
  effect: Effect.Effect<Response, AtlasDataError, Database | AtlasStorage>,
  signal?: AbortSignal,
) {
  return atlasRuntime.runPromise(
    effect.pipe(
      Effect.catchTag("AtlasDataError", (error) => Effect.succeed(atlasErrorResponse(error))),
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.failCause(cause)
          : Effect.logError("Atlas catalog request failed.").pipe(
              Effect.as(
                atlasErrorResponse(
                  new AtlasDataError({ message: "Observations are temporarily unavailable.", status: 503 }),
                ),
              ),
            ),
      ),
    ),
    { signal },
  );
}
