import { env } from "cloudflare:workers";
import { type SQL } from "drizzle-orm";
import { Context, Effect, Layer, Schema } from "effect";

import { DataError } from "#/lib/errors";

import { type Connection, connection, d1Executor } from "./sqlite";

export class Database extends Context.Service<
  Database,
  {
    connect: Effect.Effect<Connection, DataError>;
  }
>()("skywander/database/Database") {
  static readonly layer = Layer.succeed(
    Database,
    Database.of({
      connect: Effect.try({
        try: () => {
          if (!env.DATABASE) throw new Error("Missing D1 binding.");
          return connection(d1Executor(env.DATABASE));
        },
        catch: () =>
          new DataError({
            message:
              "The observation database is not configured. Report this to the site maintainer; changing the selected region will not resolve it.",
            status: 503,
          }),
      }),
    }),
  );
}

const unavailable = () =>
  new DataError({
    message:
      "The observation database did not respond. Wait a minute and retry availability or Regions. Coverage is unknown while the catalog is unreachable.",
    status: 503,
    retry_after_seconds: 60,
  });

const invalid = () =>
  new DataError({
    message:
      "The observation catalog is invalid or incomplete. Retry in a minute; if this continues, report the selected region and time to the site maintainer.",
    status: 502,
    retry_after_seconds: 60,
  });

export const query = Effect.fn("query")(function* <S extends Schema.ConstraintDecoder<unknown>>(
  statement: SQL,
  schema: S,
) {
  const database = yield* Database;
  const connection = yield* database.connect;
  const rows = yield* Effect.tryPromise(() => connection.all(statement)).pipe(
    Effect.timeout("15 seconds"),
    Effect.mapError(unavailable),
  );
  return yield* Schema.decodeUnknownEffect(Schema.mutable(Schema.Array(schema)))(rows).pipe(Effect.mapError(invalid));
});

/** Runs statements atomically, in order; D1 has no interactive transactions. */
export const batch = Effect.fn("batch")(function* (statements: readonly SQL[]) {
  const database = yield* Database;
  const connection = yield* database.connect;
  return yield* Effect.tryPromise(() => connection.batch(statements)).pipe(
    Effect.timeout("15 seconds"),
    Effect.mapError(unavailable),
  );
});
