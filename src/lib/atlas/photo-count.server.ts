import { Effect, Option, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http";

import { imageBytes } from "../images.server";
import { COVERAGE_LIMIT, coverageQuery, parseCoverage, photoCountQuery } from "./region-guide";
import type { RegionInput, RegionSelection } from "./regions";

const TAP_SYNC = "https://irsa.ipac.caltech.edu/TAP/sync";
const PhotoCount = Schema.FiniteFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0));
const archiveText = (url: string) =>
  HttpClient.get(url).pipe(
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.retry({ times: 1 }),
    Effect.flatMap((response) =>
      Effect.tryPromise(async () => {
        const body = Option.getOrThrow(HttpClientResponse.toWeb(response));
        return new TextDecoder().decode(await imageBytes(body, 4 * 1024 * 1024));
      }),
    ),
    Effect.timeout("30 seconds"),
    Effect.provide(FetchHttpClient.layer),
  );

export const getRegionCoverage = Effect.fn("getRegionCoverage")(function* (input: RegionSelection) {
  const url = `${TAP_SYNC}?${new URLSearchParams({ QUERY: coverageQuery(input), FORMAT: "csv", MAXREC: String(COVERAGE_LIMIT + 1) })}`;
  const text = yield* archiveText(url);
  return yield* Effect.try(() => parseCoverage(text));
});
export const countRegionPhotos = Effect.fn("countRegionPhotos")(function* (input: RegionInput) {
  const url = `${TAP_SYNC}?${new URLSearchParams({ QUERY: photoCountQuery(input), FORMAT: "csv" })}`;
  const text = yield* archiveText(url);
  const [header, value] = text.trim().split(/\r?\n/);
  if (header?.trim() !== "n") return yield* Effect.fail("unexpected TAP response");
  return yield* Schema.decodeUnknownEffect(PhotoCount)(value?.trim());
});
