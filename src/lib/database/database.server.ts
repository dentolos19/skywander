import { env } from "cloudflare:workers";
import { type SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { Context, Effect, Layer, Schema } from "effect";
import postgres from "postgres";

import { AtlasDataError } from "#/lib/atlas/errors";

export function getDatabase() {
  const databaseUrl = Schema.decodeUnknownSync(Schema.NonEmptyString)(env.DATABASE_URL);
  return drizzle({ client: postgres(databaseUrl, { prepare: false, max: 1 }) });
}

type QueryConnection = {
  execute: (statement: SQL) => PromiseLike<Iterable<unknown>>;
  $client: { end: (options: { timeout: number }) => PromiseLike<void> };
};

export class Database extends Context.Service<
  Database,
  {
    connect: Effect.Effect<QueryConnection, AtlasDataError>;
  }
>()("tekong/database/Database") {
  static readonly layer = Layer.succeed(
    Database,
    Database.of({
      connect: Effect.try({
        try: getDatabase,
        catch: () => new AtlasDataError({ message: "Observation database is not configured.", status: 503 }),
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
      Effect.tryPromise({
        try: () => connection.execute(statement),
        catch: () => new AtlasDataError({ message: "Observations are temporarily unavailable.", status: 503 }),
      }).pipe(Effect.map((rows) => Array.from(rows))),
    (connection) =>
      Effect.tryPromise({
        try: () => connection.$client.end({ timeout: 5 }),
        catch: () => new AtlasDataError({ message: "Observations are temporarily unavailable.", status: 503 }),
      }),
  );
  return yield* Schema.decodeUnknownEffect(Schema.mutable(Schema.Array(schema)))(rows).pipe(
    Effect.mapError(() => new AtlasDataError({ message: "The observation catalog is invalid.", status: 502 })),
  );
});
