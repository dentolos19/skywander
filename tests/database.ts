import { mock } from "bun:test";

import type { SQL } from "drizzle-orm";
import { Effect, Layer } from "effect";

import type { Database as DatabaseService } from "../src/lib/database/database.server";

mock.module("cloudflare:workers", () => ({ env: {} }));
const { Database } = await import("../src/lib/database/database.server");
export const execute = mock(async (_statement: SQL): Promise<unknown[]> => []);
export const end = mock(async (_options: { timeout: number }) => {});
export const database = Layer.succeed(Database, {
  connect: Effect.sync(() => ({ execute, $client: { end } })),
});
export const run = <A, E>(effect: Effect.Effect<A, E, DatabaseService>) =>
  Effect.runPromise(effect.pipe(Effect.provide(database)));
