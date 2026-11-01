import type A from "aladin-lite";
import { Effect, Predicate, Schema } from "effect";
import { HttpClient } from "effect/http";

import { getJson } from "./client";
import { CONSTELLATIONS } from "./constellations";
import { AtlasDataError } from "./errors";

const RightAscension = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 360 }));
const Declination = Schema.Finite.check(Schema.isBetween({ minimum: -90, maximum: 90 }));
const Radius = Schema.Finite.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(1));
const Position = Schema.Struct({ ra: RightAscension, dec: Declination });
const ObjectSchema = Schema.Struct({
  name: Schema.NonEmptyString,
  ra: RightAscension,
  dec: Declination,
  fov: Schema.optional(Schema.Finite.check(Schema.isBetween({ minimum: 0.01, maximum: 180 }))),
  type: Schema.optional(Schema.String),
});
const SimbadResponse = Schema.Struct({
  data: Schema.Array(
    Schema.Tuple([
      Schema.NonEmptyString,
      RightAscension,
      Declination,
      Schema.NullOr(Schema.String),
      Schema.NullOr(Schema.String),
      Schema.Finite,
    ]),
  ),
});

export type AtlasObject = typeof ObjectSchema.Type;

export const resolveObject = Effect.fn("resolveObject")(function* (api: Pick<typeof A, "Utils">, name: string) {
  const objectName = yield* Schema.decodeUnknownEffect(Schema.String)(name).pipe(
    Effect.map((value) => value.trim()),
    Effect.flatMap(Schema.decodeUnknownEffect(Schema.NonEmptyString)),
    Effect.mapError(() => new AtlasDataError({ message: "Enter a celestial object name.", status: 400 })),
  );
  const query = objectName
    .replace(/\s+/g, " ")
    .replace(/^Corona Austrina$/i, "Corona Australis")
    .replace(/^Serpens (Caput|Cauda)$/i, "Serpens");
  const constellation = CONSTELLATIONS.find(([title, abbreviation]) =>
    [title, abbreviation].some((alias) => alias.localeCompare(query, "en", { sensitivity: "base" }) === 0),
  );
  if (constellation) {
    const [title, , ra, dec, fov] = constellation;
    return { name: title, ra, dec, fov, type: "Constellation" };
  }
  const rawPosition = yield* Effect.callback<unknown, AtlasDataError>((resume) => {
    try {
      // shortcut: Sesame has no cancellation handle; upgrade when Aladin exposes one.
      api.Utils.Sesame.resolveAstronomicalName(
        objectName,
        (position) => resume(Effect.succeed(position)),
        (error) => {
          const notFound = Predicate.isString(error) && error.toLowerCase().includes("coo not found");
          resume(
            Effect.fail(
              new AtlasDataError({
                message: notFound ? "No known object matched that name." : "The object lookup service is unavailable.",
                status: notFound ? 404 : 503,
              }),
            ),
          );
        },
      );
    } catch {
      resume(Effect.fail(new AtlasDataError({ message: "The object name could not be resolved.", status: 503 })));
    }
  }).pipe(
    Effect.timeout("15 seconds"),
    Effect.catchTag("TimeoutError", () =>
      Effect.fail(new AtlasDataError({ message: "Object lookup took too long. Try again.", status: 503 })),
    ),
  );
  const position = yield* Schema.decodeUnknownEffect(Position)(rawPosition).pipe(
    Effect.mapError(
      () => new AtlasDataError({ message: "The object service returned an invalid position.", status: 502 }),
    ),
  );
  return { name: objectName, ...position };
});

export const identifyObject = Effect.fn("identifyObject")(function* (ra: number, dec: number, radius: number) {
  const coordinates = yield* Schema.decodeUnknownEffect(
    Schema.Struct({ ra: RightAscension, dec: Declination, radius: Radius }),
  )({ ra, dec, radius }).pipe(
    Effect.mapError(() => new AtlasDataError({ message: "The atlas position is invalid.", status: 400 })),
  );
  const query = `SELECT TOP 1 b.main_id, b.ra, b.dec, o.description, o.label, DISTANCE(POINT('ICRS', b.ra, b.dec), POINT('ICRS', ${coordinates.ra}, ${coordinates.dec})) AS dist FROM basic AS b LEFT OUTER JOIN otypedef AS o ON b.otype = o.otype WHERE CONTAINS(POINT('ICRS', b.ra, b.dec), CIRCLE('ICRS', ${coordinates.ra}, ${coordinates.dec}, ${coordinates.radius})) = 1 AND b.ra IS NOT NULL AND b.dec IS NOT NULL ORDER BY dist ASC`;
  const url = new URL("https://simbad.cds.unistra.fr/simbad/sim-tap/sync");
  url.search = new URLSearchParams({ request: "doQuery", lang: "ADQL", format: "json", query }).toString();
  const { data } = yield* getJson(
    SimbadResponse,
    url.toString(),
    "SIMBAD could not identify this atlas position.",
  ).pipe(Effect.provideService(HttpClient.TracerPropagationEnabled, false));
  const [name, objectRa, objectDec, description, label] = data[0] ?? [];
  if (!name) return null;
  return yield* Schema.decodeUnknownEffect(ObjectSchema)({
    name,
    ra: objectRa,
    dec: objectDec,
    ...((description ?? label) ? { type: description ?? label } : {}),
  }).pipe(Effect.mapError(() => new AtlasDataError({ message: "SIMBAD returned an invalid object.", status: 502 })));
});
