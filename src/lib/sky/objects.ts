import type A from "aladin-lite";
import { Effect, Predicate, Schema } from "effect";
import { HttpClient } from "effect/http";

import { getJson } from "../client";
import { DataError } from "../errors";
import { CONSTELLATIONS } from "./constellations";

const RightAscension = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 360 }));
const Declination = Schema.Finite.check(Schema.isBetween({ minimum: -90, maximum: 90 }));
const Radius = Schema.Finite.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(1));
export const Position = Schema.Struct({ ra: RightAscension, dec: Declination });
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

export type SkyObject = typeof ObjectSchema.Type;

const unavailable = "The object lookup service is unavailable.";

/** Asks CDS Sesame from the browser. An unknown name succeeds with null. */
const askSesame = Effect.fn("askSesame")(function* (api: Pick<typeof A, "Utils">, name: string) {
  const position = yield* Effect.callback<unknown, DataError>((resume) => {
    try {
      // shortcut: Sesame has no cancellation handle; upgrade when Aladin exposes one.
      api.Utils.Sesame.resolveAstronomicalName(
        name,
        (found) => resume(Effect.succeed(found)),
        (error) =>
          resume(
            Predicate.isString(error) && error.toLowerCase().includes("coo not found")
              ? Effect.succeed(null)
              : Effect.fail(new DataError({ message: unavailable, status: 503 })),
          ),
      );
    } catch {
      resume(Effect.fail(new DataError({ message: "The object name could not be resolved.", status: 503 })));
    }
  }).pipe(
    Effect.timeout("15 seconds"),
    Effect.catchTag("TimeoutError", () =>
      Effect.fail(new DataError({ message: "Object lookup took too long. Try again.", status: 503 })),
    ),
  );
  return yield* Schema.decodeUnknownEffect(Schema.NullOr(Position))(position).pipe(
    Effect.mapError(() => new DataError({ message: "The object service returned an invalid position.", status: 502 })),
  );
});

/** Asks NASA's MAST archive through this site, because MAST does not answer browsers directly. */
const askArchive = (name: string) =>
  getJson(
    Schema.Struct({ position: Schema.NullOr(Position) }),
    `/api/sky/lookup?${new URLSearchParams({ name })}`,
    unavailable,
  ).pipe(Effect.map(({ position }) => position));

export const resolveObject = Effect.fn("resolveObject")(function* (api: Pick<typeof A, "Utils">, name: string) {
  const objectName = yield* Schema.decodeUnknownEffect(Schema.String)(name).pipe(
    Effect.map((value) => value.trim()),
    Effect.flatMap(Schema.decodeUnknownEffect(Schema.NonEmptyString)),
    Effect.mapError(() => new DataError({ message: "Enter a celestial object name.", status: 400 })),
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
  const catalogName = objectName.replace(/^WISE\s+0855$/i, "WISE J085510.83-071442.5");
  // Either service can be slow or down, or miss a name the other knows, so both are asked and the first match wins.
  const notFound = new DataError({ message: "No known object matched that name.", status: 404 });
  let unknown = false;
  const position = yield* Effect.raceAll(
    [askSesame(api, catalogName), askArchive(catalogName)].map((answer) =>
      answer.pipe(
        Effect.flatMap((found) => {
          if (found) return Effect.succeed(found);
          unknown = true;
          return Effect.fail(notFound);
        }),
      ),
    ),
  ).pipe(Effect.mapError((error) => (unknown ? notFound : error)));
  return { name: objectName, ...position };
});

export const identifyObject = Effect.fn("identifyObject")(function* (ra: number, dec: number, radius: number) {
  const coordinates = yield* Schema.decodeUnknownEffect(
    Schema.Struct({ ra: RightAscension, dec: Declination, radius: Radius }),
  )({ ra, dec, radius }).pipe(
    Effect.mapError(() => new DataError({ message: "The sky position is invalid.", status: 400 })),
  );
  const query = `SELECT TOP 1 b.main_id, b.ra, b.dec, o.description, o.label, DISTANCE(POINT('ICRS', b.ra, b.dec), POINT('ICRS', ${coordinates.ra}, ${coordinates.dec})) AS dist FROM basic AS b LEFT OUTER JOIN otypedef AS o ON b.otype = o.otype WHERE CONTAINS(POINT('ICRS', b.ra, b.dec), CIRCLE('ICRS', ${coordinates.ra}, ${coordinates.dec}, ${coordinates.radius})) = 1 AND b.ra IS NOT NULL AND b.dec IS NOT NULL ORDER BY dist ASC`;
  const url = new URL("https://simbad.cds.unistra.fr/simbad/sim-tap/sync");
  url.search = new URLSearchParams({ request: "doQuery", lang: "ADQL", format: "json", query }).toString();
  const { data } = yield* getJson(SimbadResponse, url.toString(), "SIMBAD could not identify this sky position.").pipe(
    Effect.provideService(HttpClient.TracerPropagationEnabled, false),
  );
  const [name, objectRa, objectDec, description, label] = data[0] ?? [];
  if (!name) return null;
  return yield* Schema.decodeUnknownEffect(ObjectSchema)({
    name,
    ra: objectRa,
    dec: objectDec,
    ...((description ?? label) ? { type: description ?? label } : {}),
  }).pipe(Effect.mapError(() => new DataError({ message: "SIMBAD returned an invalid object.", status: 502 })));
});
