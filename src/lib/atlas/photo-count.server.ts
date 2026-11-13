import { Effect, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http";

import { photoCountQuery } from "./region-guide";
import type { RegionInput } from "./regions";

const TAP_SYNC = "https://irsa.ipac.caltech.edu/TAP/sync";
const PhotoCount = Schema.FiniteFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0));
export const countRegionPhotos = Effect.fn("countRegionPhotos")(function* (input: RegionInput) {
  const url = `${TAP_SYNC}?${new URLSearchParams({ QUERY: photoCountQuery(input), FORMAT: "csv" })}`;
  const text = yield* HttpClient.get(url).pipe(
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.flatMap((response) => response.text),
    Effect.timeout("30 seconds"),
    Effect.provide(FetchHttpClient.layer),
  );
  const [header, value] = text.trim().split(/\r?\n/);
  if (header?.trim() !== "n") return yield* Effect.fail("unexpected TAP response");
  return yield* Schema.decodeUnknownEffect(PhotoCount)(value?.trim());
});
