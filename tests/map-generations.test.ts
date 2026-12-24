import { expect, test } from "bun:test";

import { Effect } from "effect";

import { layer, sqlite } from "./helpers/sqlite";

const { getMapCatalog } = await import("../src/lib/atlas/map.server");

test("catalog shows one matching committed generation for a historical snapshot", async () => {
  const database = sqlite(false);
  const catalog = (request: string, snapshot?: string) =>
    Effect.runPromise(getMapCatalog(request, snapshot).pipe(Effect.provide(layer(database))));
  const id = (value: number) => `abcdef00-0000-5000-8000-${String(value).padStart(12, "0")}`;
  const [request, other, oldFirst, oldLast, shared, newFirst, newLast, foreign] = [1, 2, 11, 12, 13, 14, 15, 16].map(
    id,
  );
  database.run("CREATE TABLE atlas_region_requests (id text PRIMARY KEY, published_generation_id text)");
  database.run(`CREATE TABLE atlas_region_generations
    (id text PRIMARY KEY, request_id text, snapshot_ids text, created_at text)`);
  database.run("CREATE TABLE atlas_snapshots (id text PRIMARY KEY, freq text, cutoff_at text, metadata text)");
  for (const [snapshot, day] of [
    [oldFirst, 20],
    [oldLast, 22],
    [shared, 21],
    [newFirst, 20],
    [newLast, 22],
    [foreign, 23],
  ] as const)
    database.run("INSERT INTO atlas_snapshots VALUES (?, '0.910um', ?, ?)", [
      snapshot,
      `2026-07-${day}T00:00:00.000Z`,
      JSON.stringify({ coverage: { atlas_fraction: 0.5 } }),
    ]);
  database.run("INSERT INTO atlas_region_requests VALUES (?, ?), (?, ?)", [request, id(23), other, id(24)]);
  for (const [generation, owner, snapshots, created] of [
    [id(21), request, [oldFirst, shared], "2026-01-01"],
    [id(22), request, [oldFirst, shared, oldLast], "2026-01-02"],
    [id(23), request, [newFirst, shared, newLast], "2026-01-03"],
    [id(24), other, [oldFirst, foreign], "2026-01-04"],
  ] as const)
    database.run("INSERT INTO atlas_region_generations VALUES (?, ?, ?, ?)", [
      generation,
      owner,
      JSON.stringify(snapshots),
      `${created}T00:00:00.000Z`,
    ]);

  const ids = (result: Awaited<ReturnType<typeof catalog>>) => result.snapshots.map((snapshot) => snapshot.id);
  expect(ids(await catalog(request))).toEqual([newLast, shared, newFirst]);
  expect(ids(await catalog(request, oldFirst))).toEqual([oldLast, shared, oldFirst]);
  expect(ids(await catalog(request, oldFirst.toUpperCase()))).toEqual([oldLast, shared, oldFirst]);
  expect(ids(await catalog(request, shared))).toEqual([newLast, shared, newFirst]);
  await expect(catalog(request, foreign)).rejects.toThrow("does not belong");
});
