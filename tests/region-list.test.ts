import { afterEach, expect, test } from "bun:test";

import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

import "./container";
import { execute, run } from "./database";

const { cancelRegion, createRegion, listRegions, requeueRegion } = await import("../src/lib/atlas/regions.server");
const { PROCESSING_VERSION } = await import("../src/lib/atlas/regions");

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
  processing_version: PROCESSING_VERSION,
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

test("retrying a limited request retains work and enforces attempt quotas", async () => {
  const dialect = new PgDialect();
  const originalDev = process.env.DEV;
  delete process.env.DEV;
  let state = "limited";
  let attempts = 1;
  let quotaBlocked = false;
  let quotaChecks = 0;
  let updates = 0;
  execute.mockImplementation(async (statement: SQL) => {
    const query = dialect.sqlToQuery(statement);
    if (query.sql.includes("SELECT id,state,attempts"))
      return [{ id, state, attempts, processing_version: PROCESSING_VERSION, inventory_compatible: true }];
    if (query.sql.includes("WITH events AS MATERIALIZED")) {
      quotaChecks += 1;
      const now = Date.now();
      return [
        {
          now_ms: now,
          midnight_ms: now + 86_400_000,
          attempts: [],
          client_attempts: quotaBlocked ? [now, now, now] : [],
          wakes: [],
          client_wakes: [],
        },
      ];
    }
    if (query.sql.includes("SET state='queued'")) {
      expect(query.sql).toContain("THEN NULL ELSE inventory END");
      expect(query.sql).toContain("THEN 0 ELSE attempts END");
      expect(query.sql).toContain("THEN '{}'::jsonb ELSE counts - 'detecting' END");
      expect(query.params.filter((parameter) => parameter === false)).toHaveLength(3);
      state = "queued";
      updates += 1;
      return [];
    }
    if (query.sql.includes("SELECT least(")) return [{ slots: 0 }];
    if (query.sql.includes("FROM atlas_region_requests r WHERE r.id=")) return [{ ...active, state }];
    return [];
  });
  const request = new Request("https://example.com/api/sky/region-requests/retry", {
    method: "POST",
    headers: { Origin: "https://example.com" },
  });
  try {
    const result = await run(requeueRegion(request, id, false));
    expect(result.status).toBe(202);
    expect(state).toBe("queued");
    expect(attempts).toBe(1);
    expect(quotaChecks).toBe(1);
    expect(updates).toBe(1);

    state = "limited";
    quotaBlocked = true;
    await expect(run(requeueRegion(request, id, false))).rejects.toThrow("hourly region processing limit");
    expect(state).toBe("limited");
    expect(updates).toBe(1);
    attempts = 3;
    await expect(run(requeueRegion(request, id, false))).rejects.toThrow("retry limit");
    expect(quotaChecks).toBe(2);
    expect(updates).toBe(1);
  } finally {
    if (originalDev === undefined) delete process.env.DEV;
    else process.env.DEV = originalDev;
  }
});

test("retry and refresh reject old or unverifiable processing checkpoints", async () => {
  const dialect = new PgDialect();
  let version: string | null = null;
  let inventoryCompatible = true;
  let state = "failed";
  let mutations = 0;
  execute.mockImplementation(async (statement: SQL) => {
    const text = dialect.sqlToQuery(statement).sql;
    if (text.includes("SELECT id,state,attempts"))
      return [{ id, state, attempts: 1, processing_version: version, inventory_compatible: inventoryCompatible }];
    if (text.includes("SET state='queued'") || text.includes("SET updated_at=now()")) mutations += 1;
    return [];
  });
  const request = new Request("https://example.com/api/sky/region-requests/retry", {
    method: "POST",
    headers: { Origin: "https://example.com" },
  });
  for (const refresh of [false, true]) {
    for (const value of [null, "old-version"]) {
      version = value;
      await expect(run(requeueRegion(request, id, refresh))).rejects.toThrow(
        "Choose Analysis → New Analysis → Run Analysis",
      );
    }
    version = PROCESSING_VERSION;
    inventoryCompatible = false;
    await expect(run(requeueRegion(request, id, refresh))).rejects.toThrow(
      "Choose Analysis → New Analysis → Run Analysis",
    );
    inventoryCompatible = true;
  }
  state = "processing";
  version = null;
  await expect(run(requeueRegion(request, id, false))).rejects.toMatchObject({ status: 409 });
  expect(mutations).toBe(0);
});

test("new requests persist their version and repeated submissions reuse the request", async () => {
  const dialect = new PgDialect();
  const originalDev = process.env.DEV;
  process.env.DEV = "true";
  let inserted: typeof parameters | undefined;
  let requestHash: unknown;
  let inserts = 0;
  execute.mockImplementation(async (statement: SQL) => {
    const query = dialect.sqlToQuery(statement);
    if (query.sql.includes("SELECT id,state,attempts FROM atlas_region_requests WHERE request_hash=")) {
      if (requestHash !== undefined) expect(query.params[0]).toBe(requestHash);
      return inserted ? [{ id, state: "queued", attempts: 0 }] : [];
    }
    if (query.sql.includes("INSERT INTO atlas_regions")) return [{ id: regionId }];
    if (query.sql.includes("INSERT INTO atlas_region_requests")) {
      requestHash = query.params[2];
      inserted = JSON.parse(String(query.params[3]));
      inserts += 1;
      return [{ id }];
    }
    if (query.sql.includes("SELECT least(")) return [{ slots: 0 }];
    if (query.sql.includes("FROM atlas_region_requests r WHERE r.id="))
      return [{ ...active, parameters: inserted, state: "queued" }];
    return [];
  });
  const request = () =>
    new Request("https://example.com/api/sky/regions", {
      method: "POST",
      headers: { Origin: "https://example.com", "Content-Type": "application/json" },
      body: JSON.stringify(parameters),
    });
  try {
    expect((await run(createRegion(request()))).status).toBe(202);
    expect(inserted?.processing_version).toBe(PROCESSING_VERSION);
    expect((await run(createRegion(request()))).status).toBe(202);
    expect(inserts).toBe(1);
  } finally {
    if (originalDev === undefined) delete process.env.DEV;
    else process.env.DEV = originalDev;
  }
});
