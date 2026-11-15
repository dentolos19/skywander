import { env } from "cloudflare:workers";
import { type SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { Context, Effect, Layer, Schema } from "effect";
import postgres from "postgres";

import { DataError } from "#/lib/errors";

export function getDatabase() {
  const databaseUrl = Schema.decodeUnknownSync(Schema.NonEmptyString)(env.DATABASE_URL);
  return drizzle({ client: postgres(databaseUrl, { connect_timeout: 10, max: 1, prepare: false }) });
}

type QueryConnection = {
  execute: (statement: SQL) => PromiseLike<Iterable<unknown>>;
  $client: { end: (options: { timeout: number }) => PromiseLike<void> };
};

export class Database extends Context.Service<
  Database,
  {
    connect: Effect.Effect<QueryConnection, DataError>;
  }
>()("tekong/database/Database") {
  static readonly layer = Layer.succeed(
    Database,
    Database.of({
      connect: Effect.try({
        try: getDatabase,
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

export const query = Effect.fn("query")(function* <S extends Schema.ConstraintDecoder<unknown>>(
  statement: SQL,
  schema: S,
) {
  const database = yield* Database;
  // Worker sockets belong to one query and must close before its request ends.
  const rows = yield* Effect.acquireUseRelease(
    database.connect,
    (connection) =>
      Effect.tryPromise(() => connection.execute(statement)).pipe(
        Effect.timeout("15 seconds"),
        Effect.mapError(
          () =>
            new DataError({
              message:
                "The observation database did not respond. Wait a minute and retry availability or Regions. Coverage is unknown while the catalog is unreachable.",
              status: 503,
              retry_after_seconds: 60,
            }),
        ),
        Effect.map((rows) => Array.from(rows)),
      ),
    (connection) =>
      Effect.tryPromise(() => connection.$client.end({ timeout: 5 })).pipe(
        Effect.catch(() =>
          Effect.logWarning("Observation database connection cleanup failed; the query outcome was retained."),
        ),
      ),
  );
  return yield* Schema.decodeUnknownEffect(Schema.mutable(Schema.Array(schema)))(rows).pipe(
    Effect.mapError(
      () =>
        new DataError({
          message:
            "The observation catalog is invalid or incomplete. Retry in a minute; if this continues, report the selected region and time to the site maintainer.",
          status: 502,
          retry_after_seconds: 60,
        }),
    ),
  );
});
