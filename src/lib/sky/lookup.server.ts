import { Effect, Option, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http";

import { DataError } from "../errors";
import { imageBytes } from "../images.server";
import { Position } from "./objects";

const ObjectName = Schema.String.check(Schema.isPattern(/^[^\p{Cc}]{1,100}$/u));
const Reply = Schema.fromJsonString(
  Schema.Struct({ resolvedCoordinate: Schema.Array(Schema.Struct({ ra: Schema.Finite, decl: Schema.Finite })) }),
);

export const normalizeName = (name: string | null) =>
  Schema.decodeUnknownEffect(ObjectName)(name?.trim().replace(/\s+/g, " ").toLowerCase()).pipe(
    Effect.mapError(() => new DataError({ message: "Enter a celestial object name.", status: 400 })),
  );

/** Finds a name through NASA's MAST archive, which asks SIMBAD and NED and remembers their answers. */
export const lookupName = Effect.fn("lookupName")(function* (name: string) {
  const request = JSON.stringify({ service: "Mast.Name.Lookup", params: { input: name, format: "json" } });
  const [found] = yield* HttpClient.get(
    `https://mast.stsci.edu/api/v0/invoke?${new URLSearchParams({ request })}`,
  ).pipe(
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.flatMap((response) =>
      Effect.tryPromise(async () =>
        new TextDecoder().decode(await imageBytes(Option.getOrThrow(HttpClientResponse.toWeb(response)), 65_536)),
      ),
    ),
    Effect.flatMap(Schema.decodeUnknownEffect(Reply)),
    Effect.map((reply) => reply.resolvedCoordinate),
    Effect.timeout("14 seconds"),
    Effect.provide(FetchHttpClient.layer),
    // A redirect fails the status check above. Workers refuse to send a request with `redirect: "error"`.
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
    Effect.mapError(() => new DataError({ message: "The object lookup service is unavailable.", status: 503 })),
  );
  if (!found) return null;
  return yield* Schema.decodeUnknownEffect(Position)({ ra: found.ra, dec: found.decl }).pipe(
    Effect.mapError(() => new DataError({ message: "The object service returned an invalid position.", status: 502 })),
  );
});
