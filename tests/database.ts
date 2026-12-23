import { mock } from "bun:test";

import type { SQL } from "drizzle-orm";
import { Effect, Layer } from "effect";

import type { Database as DatabaseService } from "../src/lib/database/database.server";
import { compile, type Row } from "../src/lib/database/sqlite";

mock.module("cloudflare:workers", () => ({ env: {}, WorkerEntrypoint: class {}, waitUntil: mock() }));
const { Database } = await import("../src/lib/database/database.server");
export const execute = mock(async (_statement: SQL): Promise<Row[]> => []);
export const batch = mock(async (statements: readonly SQL[]): Promise<Row[][]> => statements.map(() => []));
// Request changes hold the `atlas/requests` lease; grant it here so mocks only see the work itself.
async function all(statement: SQL) {
  const { sql, params } = compile(statement);
  if (sql.startsWith("INSERT INTO atlas_locks")) return [{ token: params[1] }];
  if (sql.startsWith("DELETE FROM atlas_locks")) return [];
  return execute(statement);
}
export const database = Layer.succeed(Database, {
  connect: Effect.sync(() => ({ all, batch })),
});
export const run = <A, E>(effect: Effect.Effect<A, E, DatabaseService>) =>
  Effect.runPromise(effect.pipe(Effect.provide(database)));
