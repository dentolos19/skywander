import { Effect, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http";

import { DataError } from "./errors";

export const getJson = Effect.fn("getJson")(
  <S extends Schema.ConstraintDecoder<unknown>>(
    schema: S,
    url: string,
    message: string,
    timeout: `${number} seconds` = "15 seconds",
  ) =>
    HttpClient.get(url).pipe(
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.flatMap(HttpClientResponse.schemaBodyJson(schema)),
      Effect.timeout(timeout),
      Effect.mapError(() => new DataError({ message, status: 503 })),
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
      new DataError({
        message: "An Atlas image could not be loaded. Please try again.",
        status: 503,
      }),
  ),
  Effect.provide(FetchHttpClient.layer),
);
