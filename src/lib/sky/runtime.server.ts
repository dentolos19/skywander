import { Cause, Effect, Layer, ManagedRuntime } from "effect";

import { Database } from "#/lib/database/database.server";

import { SkyDataError } from "./errors";
import { SkyStorage } from "./manifest.server";

export const skyRuntime = ManagedRuntime.make(Layer.mergeAll(Database.layer, SkyStorage.layer));

export function skyErrorResponse(error: SkyDataError) {
  return Response.json(
    { error: error.message },
    {
      status: error.status,
      headers: { "Cache-Control": "no-store" },
    },
  );
}

export function runResponse(
  effect: Effect.Effect<Response, SkyDataError, Database | SkyStorage>,
  signal?: AbortSignal,
) {
  return skyRuntime.runPromise(
    effect.pipe(
      Effect.catchTag("SkyDataError", (error) => Effect.succeed(skyErrorResponse(error))),
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.failCause(cause)
          : Effect.logError("Sky catalog request failed.").pipe(
              Effect.as(
                skyErrorResponse(
                  new SkyDataError({ message: "Observations are temporarily unavailable.", status: 503 }),
                ),
              ),
            ),
      ),
    ),
    { signal },
  );
}
