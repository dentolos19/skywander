import { expect, test } from "bun:test";

import { Effect } from "effect";

import "./helpers/container";
import { layer, sqlite } from "./helpers/sqlite";

const { regionObservations } = await import("../src/lib/atlas/regions.server");

test("observations follow the current or newest matching snapshot generation", async () => {
  const database = sqlite(false);
  const observe = (request: string, generation: string | null = null, snapshot: string | null = null) =>
    Effect.runPromise(regionObservations(request, generation, null, snapshot).pipe(Effect.provide(layer(database))));
  const id = (value: number) => `abcdef00-0000-5000-8000-${String(value).padStart(12, "0")}`;
  const [request, other, shared, historical, foreign, oldest, newer, current, foreignGeneration] = [
    1, 2, 11, 12, 13, 21, 22, 23, 24,
  ].map(id);
  const source = { source_id: "source", processing_version: "revision" };
  database.run("CREATE TABLE atlas_region_requests (id text PRIMARY KEY, published_generation_id text)");
  database.run(`CREATE TABLE atlas_region_generations
    (id text PRIMARY KEY, request_id text, snapshot_ids text, evidence text, created_at text)`);
  database.run("CREATE TABLE atlas_snapshots (id text PRIMARY KEY, metadata text)");
  for (const snapshot of [shared, historical, foreign])
    database.run("INSERT INTO atlas_snapshots VALUES (?, ?)", [snapshot, JSON.stringify({ observations: [source] })]);
  database.run("INSERT INTO atlas_region_requests VALUES (?, ?), (?, ?)", [request, current, other, foreignGeneration]);
  for (const [generation, owner, snapshots, reason, created] of [
    [oldest, request, [shared, historical], "oldest", "2026-01-01"],
    [newer, request, [shared, historical], "newer", "2026-01-02"],
    [current, request, [shared], "current", "2026-01-03"],
    [foreignGeneration, other, [foreign], "foreign", "2026-01-04"],
  ] as const)
    database.run("INSERT INTO atlas_region_generations VALUES (?, ?, ?, ?, ?)", [
      generation,
      owner,
      JSON.stringify(snapshots),
      JSON.stringify([{ ...source, reason }]),
      `${created}T00:00:00.000Z`,
    ]);

  expect((await observe(request)).observations[0].reason).toBe("current");
  expect((await observe(request, null, shared)).observations[0].reason).toBe("current");
  expect((await observe(request, null, historical)).observations[0].reason).toBe("newer");
  expect((await observe(request, oldest, shared)).observations[0].reason).toBe("oldest");
  expect((await observe(request.toUpperCase(), null, historical.toUpperCase())).observations[0].reason).toBe("newer");
  await expect(observe(request, null, foreign)).rejects.toThrow("Observation metadata is not available");
});
