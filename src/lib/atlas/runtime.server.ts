import { Cause, Effect, Layer, ManagedRuntime } from "effect";

import { Database } from "#/lib/database/database.server";

import { DataError } from "../errors";
import { AtlasStorage } from "./manifest.server";

export const atlasRuntime = ManagedRuntime.make(Layer.mergeAll(Database.layer, AtlasStorage.layer));

export function atlasErrorResponse(error: DataError) {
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

export function runResponse(effect: Effect.Effect<Response, DataError, Database | AtlasStorage>, signal?: AbortSignal) {
  return atlasRuntime.runPromise(
    effect.pipe(
      Effect.catchTag("AtlasDataError", (error) => Effect.succeed(atlasErrorResponse(error))),
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.failCause(cause)
          : Effect.logError("Atlas catalog request failed.").pipe(
              Effect.as(
                atlasErrorResponse(
                  new DataError({
                    message:
                      "The observation catalog is temporarily unavailable. Wait a minute and retry. Previously loaded imagery can still be viewed; an unavailable catalog does not mean there are no observations.",
                    status: 503,
                    retry_after_seconds: 60,
                  }),
                ),
              ),
            ),
      ),
    ),
    { signal },
  );
}
