import { afterEach, expect, test } from "bun:test";

import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

import "./container";
import { execute, run } from "./database";

const { cancelRegion, listRegions } = await import("../src/lib/atlas/regions.server");

const id = "67492453-5123-59c7-9634-7862b563242b";
const regionId = "97ed593f-4f01-4b2d-99fe-2850cf6afd63";
const parameters = {
  ra: 270,
  dec: 66,
  size_deg: 0.3,
  start_date: "2026-07-01",
  end_date: "2026-07-02",
  freq: "0.910um",
  collection: "spherex_qr3",
  pixel_scale_arcsec: 6.2,
};
const active = {
  id,
  region_id: regionId,
  parameters,
  state: "processing",
  counts: { processed: 1 },
  error: null,
  created_at: "2026-11-09T00:00:00Z",
  updated_at: "2026-11-09T00:01:00Z",
  published_generation_id: null,
  snapshots: [],
  inventory: { private_key: "secret" },
};
const canceled = {
  ...active,
  id: "67492453-5123-59c7-9634-7862b563242c",
  state: "canceled",
  error: "Processing was canceled.",
};

afterEach(() => execute.mockReset());

test("region list includes active jobs without exposing internal request fields", async () => {
  const dialect = new PgDialect();
  execute.mockImplementation(async (statement: SQL) => {
    const text = dialect.sqlToQuery(statement).sql;
    if (text.includes("WHERE r.state IN ('queued'")) return [active];
    if (text.includes("WHERE r.state IN ('failed'")) return [canceled];
    return [];
  });
  const result = await run(listRegions(null));
  expect(result.regions).toEqual([]);
  expect(result.processing).toHaveLength(1);
  expect(result.processing[0]).toMatchObject({ id, state: "processing", counts: { processed: 1 } });
  expect(result.processing[0]).not.toHaveProperty("inventory");
  expect(result.failed).toHaveLength(1);
  expect(result.failed[0]).toMatchObject({ id: canceled.id, state: "canceled" });
  expect(result.failed[0]).not.toHaveProperty("inventory");
  expect(result.next_cursor).toBeNull();
});

test("cancel revokes an active lease and is idempotent for terminal requests", async () => {
  const dialect = new PgDialect();
  let state = "processing";
  let lease: string | null = id;
  let updates = 0;
  execute.mockImplementation(async (statement: SQL) => {
    const text = dialect.sqlToQuery(statement).sql;
    if (text.includes("SET state='canceled'")) {
      expect(text).toContain("lease_token=NULL,lease_expires_at=NULL");
      if (state !== "processing") return [];
      state = "canceled";
      lease = null;
      updates += 1;
      return [{ id }];
    }
    if (text.includes("SELECT id FROM atlas_region_requests")) return [{ id }];
    if (text.includes("FROM atlas_region_requests r WHERE r.id="))
      return [{ ...active, state, error: state === "canceled" ? "Processing was canceled." : null }];
    return [];
  });
  const request = new Request("https://example.com/api/sky/region-requests/cancel", {
    method: "POST",
    headers: { Origin: "https://example.com" },
  });
  expect((await run(cancelRegion(request, id))).status).toBe(200);
  expect(state).toBe("canceled");
  expect(lease).toBeNull();
  expect((await run(cancelRegion(request, id))).status).toBe(200);
  expect(updates).toBe(1);
  state = "ready";
  expect((await run(cancelRegion(request, id))).status).toBe(200);
  expect(state).toBe("ready");
  expect(updates).toBe(1);
  const otherOrigin = new Request("https://example.com/api/sky/region-requests/cancel", {
    method: "POST",
    headers: { Origin: "https://other.example" },
  });
  await expect(run(cancelRegion(otherOrigin, id))).rejects.toThrow("must come from this site");
});
