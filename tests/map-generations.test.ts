import { expect, test } from "bun:test";

import type { SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { Effect, Layer } from "effect";
import postgres from "postgres";

import "./database";

const { Database } = await import("../src/lib/database/database.server");
const { getMapCatalog } = await import("../src/lib/atlas/map.server");
const testUrl = process.env.ATLAS_TEST_DATABASE_URL;

test.skipIf(!testUrl)("catalog shows one matching committed generation for a historical snapshot", async () => {
  const client = postgres(testUrl!, { max: 1 });
  const database = drizzle({ client });
  const layer = Layer.succeed(Database, {
    connect: Effect.succeed({
      execute: (statement: SQL) => database.execute(statement),
      $client: { end: async () => {} },
    }),
  });
  const catalog = (request: string, snapshot?: string) =>
    Effect.runPromise(getMapCatalog(request, snapshot).pipe(Effect.provide(layer)));
  const id = (value: number) => `abcdef00-0000-5000-8000-${String(value).padStart(12, "0")}`;
  const [request, other, oldFirst, oldLast, shared, newFirst, newLast, foreign] = [1, 2, 11, 12, 13, 14, 15, 16].map(
    id,
  );
  try {
    await client`CREATE TEMP TABLE atlas_region_requests (id uuid PRIMARY KEY, published_generation_id uuid)`;
    await client`CREATE TEMP TABLE atlas_region_generations
      (id uuid PRIMARY KEY, request_id uuid, snapshot_ids jsonb, created_at timestamptz)`;
    await client`CREATE TEMP TABLE atlas_snapshots (id uuid PRIMARY KEY, freq text, cutoff_at timestamptz, metadata jsonb)`;
    for (const [snapshot, day] of [
      [oldFirst, 20],
      [oldLast, 22],
      [shared, 21],
      [newFirst, 20],
      [newLast, 22],
      [foreign, 23],
    ] as const) {
      await client`INSERT INTO atlas_snapshots VALUES (${snapshot}::uuid, '0.910um',
        ${`2026-07-${day}T00:00:00Z`}::timestamptz, ${JSON.stringify({ coverage: { atlas_fraction: 0.5 } })}::jsonb)`;
    }
    await client`INSERT INTO atlas_region_requests VALUES (${request}::uuid, ${id(23)}::uuid), (${other}::uuid, ${id(24)}::uuid)`;
    for (const [generation, owner, snapshots, created] of [
      [id(21), request, [oldFirst, shared], "2026-01-01"],
      [id(22), request, [oldFirst, shared, oldLast], "2026-01-02"],
      [id(23), request, [newFirst, shared, newLast], "2026-01-03"],
      [id(24), other, [oldFirst, foreign], "2026-01-04"],
    ] as const) {
      await client`INSERT INTO atlas_region_generations VALUES (${generation}::uuid, ${owner}::uuid,
        ${JSON.stringify(snapshots)}::jsonb, ${created}::timestamptz)`;
    }

    const ids = (result: Awaited<ReturnType<typeof catalog>>) => result.snapshots.map((snapshot) => snapshot.id);
    expect(ids(await catalog(request))).toEqual([newLast, shared, newFirst]);
    expect(ids(await catalog(request, oldFirst))).toEqual([oldLast, shared, oldFirst]);
    expect(ids(await catalog(request, oldFirst.toUpperCase()))).toEqual([oldLast, shared, oldFirst]);
    expect(ids(await catalog(request, shared))).toEqual([newLast, shared, newFirst]);
    await expect(catalog(request, foreign)).rejects.toThrow("does not belong");
  } finally {
    await client.end();
  }
});
