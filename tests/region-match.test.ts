import { afterEach, expect, test } from "bun:test";

import { type SQL } from "drizzle-orm";
import { SQLiteDialect } from "drizzle-orm/sqlite-core";

import "./helpers/container";
import { PROCESSING_VERSION, regionParameters, regionRequestKey } from "../src/lib/atlas/regions";
import { execute, run } from "./helpers/database";
const { createRegion, getExactRegion } = await import("../src/lib/atlas/regions.server");
const { digest } = await import("../src/lib/http.server");

const id = "00000000-0000-5000-8000-000000000001";
const input = {
  ra: 0,
  dec: 66,
  size_deg: 0.5,
  start_date: "2026-07-01",
  end_date: "2026-07-02",
  freq: "0.910um" as const,
};
const ready = {
  id,
  region_id: id,
  parameters: regionParameters(input),
  state: "ready",
  counts: {},
  error: null,
  created_at: "2026-11-01T00:00:00Z",
  updated_at: "2026-11-01T00:00:00Z",
  published_generation_id: id,
  snapshots: [{ id, freq: "0.910um", cutoff_at: "2026-07-02T00:00:00Z", coverage: 0.5 }],
};
const params = (value = input) =>
  new URLSearchParams(Object.entries(value).map(([key, value]) => [key, String(value)]));
const dialect = new SQLiteDialect();
afterEach(() => execute.mockReset());

test("exact cached matches require committed imagery and the full current request identity", async () => {
  const expected = await digest(regionRequestKey(regionParameters(input)));
  execute.mockImplementation(async (statement: SQL) => {
    const { sql, params } = dialect.sqlToQuery(statement);
    expect(sql).not.toMatch(/INSERT|UPDATE|DELETE/);
    if (sql.includes("r.request_hash=")) {
      expect(sql).toContain("g.id=r.published_generation_id AND g.request_id=r.id");
      expect(sql).toContain("FROM json_each(g.snapshot_ids) member JOIN atlas_snapshots s ON s.id=member.value");
      expect(params).toContain(PROCESSING_VERSION);
      return params[0] === expected ? [{ id }] : [];
    }
    return [ready];
  });
  expect((await run(getExactRegion(params()))).region?.id).toBe(id);
  expect((await run(getExactRegion(params({ ...input, ra: 360 })))).region?.id).toBe(id);
  for (const changed of [
    { ...input, ra: 0.001 },
    { ...input, dec: 65 },
    { ...input, size_deg: 0.3 },
    { ...input, start_date: "2026-06-30" },
    { ...input, end_date: "2026-07-03" },
    { ...input, freq: "0.931um" as typeof input.freq },
  ])
    expect((await run(getExactRegion(params(changed)))).region).toBeNull();
});

test("invalid cache settings are rejected before database access", async () => {
  const value = params();
  value.set("ra", "");
  await expect(run(getExactRegion(value))).rejects.toMatchObject({ status: 400 });
  expect(execute).not.toHaveBeenCalled();
});

test("loading an exact ready request bypasses exhausted quotas and never queues or wakes work", async () => {
  execute.mockImplementation(async (statement: SQL) => {
    const { sql } = dialect.sqlToQuery(statement);
    if (sql.includes("SELECT id,state,attempts FROM atlas_region_requests WHERE request_hash="))
      return [{ id, state: "ready", attempts: 3 }];
    if (sql.includes("FROM atlas_region_requests r WHERE r.id=")) return [ready];
    if (/INSERT|UPDATE|DELETE|WITH events|SELECT least/.test(sql))
      throw new Error("Cached loads must not mutate or consume quota");
    return [];
  });
  const response = await run(
    createRegion(
      new Request("https://example.test/api/sky/regions", {
        method: "POST",
        headers: { Origin: "https://example.test", "Content-Type": "application/json" },
        body: JSON.stringify(input),
      }),
    ),
  );
  expect(response.status).toBe(200);
  expect(((await response.json()) as { id: string }).id).toBe(id);
});
