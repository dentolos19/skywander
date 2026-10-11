import { mock } from "bun:test";

import { Effect, Layer } from "effect";

mock.module("cloudflare:workers", () => ({ env: {} }));
const { Database } = await import("../src/lib/database/database.server");
export const execute = mock(async () => []);
export const end = mock(async () => {});
export const database = Layer.succeed(Database, {
  connect: Effect.sync(() => ({ execute, $client: { end } })),
});
export const run = (effect) => Effect.runPromise(effect.pipe(Effect.provide(database)));
