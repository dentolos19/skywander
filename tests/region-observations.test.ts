import { expect, test } from "bun:test";

import type { SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { Effect, Layer } from "effect";
import postgres from "postgres";

import "./container";
import "./database";

const { Database } = await import("../src/lib/database/database.server");
const { regionObservations } = await import("../src/lib/atlas/regions.server");
const testUrl = process.env.ATLAS_TEST_DATABASE_URL;

test.skipIf(!testUrl)("observations follow the current or newest matching snapshot generation", async () => {
  expect(["localhost", "127.0.0.1"]).toContain(new URL(testUrl!).hostname);
  const client = postgres(testUrl!, { max: 1 });
  const database = drizzle({ client });
  const layer = Layer.succeed(Database, {
    connect: Effect.succeed({
      execute: (statement: SQL) => database.execute(statement),
      $client: { end: async () => {} },
    }),
  });
  const observe = (request: string, generation: string | null = null, snapshot: string | null = null) =>
    Effect.runPromise(regionObservations(request, generation, null, snapshot).pipe(Effect.provide(layer)));
  const id = (value: number) => `abcdef00-0000-5000-8000-${String(value).padStart(12, "0")}`;
  const [request, other, shared, historical, foreign, oldest, newer, current, foreignGeneration] = [
    1, 2, 11, 12, 13, 21, 22, 23, 24,
  ].map(id);
  const source = { source_id: "source", processing_version: "revision" };
  try {
    await client`CREATE TEMP TABLE atlas_region_requests (id uuid PRIMARY KEY, published_generation_id uuid)`;
    await client`CREATE TEMP TABLE atlas_region_generations
      (id uuid PRIMARY KEY, request_id uuid, snapshot_ids jsonb, evidence jsonb, created_at timestamptz)`;
    await client`CREATE TEMP TABLE atlas_snapshots (id uuid PRIMARY KEY, metadata jsonb)`;
    for (const snapshot of [shared, historical, foreign]) {
      await client`INSERT INTO atlas_snapshots VALUES (${snapshot}::uuid,
        ${JSON.stringify({ observations: [source] })}::jsonb)`;
    }
    await client`INSERT INTO atlas_region_requests VALUES (${request}::uuid, ${current}::uuid),
      (${other}::uuid, ${foreignGeneration}::uuid)`;
    for (const [generation, owner, snapshots, reason, created] of [
      [oldest, request, [shared, historical], "oldest", "2026-01-01"],
      [newer, request, [shared, historical], "newer", "2026-01-02"],
      [current, request, [shared], "current", "2026-01-03"],
      [foreignGeneration, other, [foreign], "foreign", "2026-01-04"],
    ] as const) {
      await client`INSERT INTO atlas_region_generations VALUES (${generation}::uuid, ${owner}::uuid,
        ${JSON.stringify(snapshots)}::jsonb, ${JSON.stringify([{ ...source, reason }])}::jsonb,
        ${created}::timestamptz)`;
    }

    expect((await observe(request)).observations[0].reason).toBe("current");
    expect((await observe(request, null, shared)).observations[0].reason).toBe("current");
    expect((await observe(request, null, historical)).observations[0].reason).toBe("newer");
    expect((await observe(request, oldest, shared)).observations[0].reason).toBe("oldest");
    await expect(observe(request, null, foreign)).rejects.toThrow("Observation metadata is not available");
  } finally {
    await client.end();
  }
});
