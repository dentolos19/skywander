import { Effect, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http";

import { AtlasDataError } from "./errors";

export const getJson = Effect.fn("getJson")(
  <S extends Schema.ConstraintDecoder<unknown>>(schema: S, url: string, message: string) =>
    HttpClient.get(url).pipe(
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.flatMap(HttpClientResponse.schemaBodyJson(schema)),
      Effect.timeout("15 seconds"),
      Effect.mapError(() => new AtlasDataError({ message, status: 503 })),
      Effect.provide(FetchHttpClient.layer),
    ),
);

export const preload = Effect.fn("preload")(
  function* (url: string) {
    const response = yield* HttpClient.get(url).pipe(Effect.flatMap(HttpClientResponse.filterStatusOk));
    const buffer = yield* response.arrayBuffer;
    yield* Effect.acquireUseRelease(
      Effect.tryPromise(() => createImageBitmap(new Blob([buffer]))),
      () => Effect.void,
      (bitmap) => Effect.sync(() => bitmap.close()),
    );
  },
  Effect.timeout("15 seconds"),
  Effect.mapError(
    () =>
      new AtlasDataError({
        message: "A comparison image could not be loaded. Please try again.",
        status: 503,
      }),
  ),
  Effect.provide(FetchHttpClient.layer),
);
