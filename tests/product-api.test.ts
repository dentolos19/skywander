import { afterEach, expect, test } from "bun:test";

import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

import { CANDIDATE_VERSION } from "../src/lib/atlas/candidates";
import { PROCESSING_VERSION } from "../src/lib/atlas/regions";

import "./container";
import { execute, run } from "./database";

const { createProduct, getProduct, productAsset, retryProduct } = await import("../src/lib/atlas/products.server");
const dialect = new PgDialect();
const id = "67492453-5123-59c7-9634-7862b563242b";
const lease = "67492453-5123-59c7-9634-7862b563242c";
const product = {
  id,
  parameters: { kind: "cube", ra: 0, dec: 0, size_deg: 0.3 },
  state: "ready",
  counts: { channels_processed: 100 },
  error: null,
  created_at: "2026-11-15T00:00:00Z",
  updated_at: "2026-11-15T00:01:00Z",
  result: {
    kind: "cube",
    width: 30,
    height: 30,
    region: { ra: 0, dec: 0, size_deg: 0.3 },
    wcs: {
      CTYPE1: "RA---TAN",
      CTYPE2: "DEC--TAN",
      CRVAL1: 0,
      CRVAL2: 0,
      CRPIX1: 15,
      CRPIX2: 15,
      CDELT1: -0.001,
      CDELT2: 0.001,
    },
    release: "dr1",
    units: "MJy/sr",
    date_start: "2025-01-01",
    date_end: "2025-06-01",
    source_tiles: [],
    channels: Array.from({ length: 102 }, (_, index) => ({
      index,
      number: index + 1,
      detector: 1,
      subchannel: index + 1,
      wavelength_um: 1,
      min_um: 0.9,
      max_um: 1.1,
      bandwidth_um: 0.2,
      available: index === 0,
      coverage: index === 0 ? 1 : 0,
      preview: index === 0 ? "channel-000.png" : null,
      unavailable_reason: index === 0 ? null : "no_data",
    })),
    assets: { "cube.fits": "internal" },
  },
  assets: ["cube.fits", "channel-000.png"],
};
const submit = (value: unknown, origin = "https://example.com") =>
  new Request("https://example.com/api/sky/products", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify(value),
  });

afterEach(() => execute.mockReset());

test("product requests reject unknown source keys and unsafe inputs before database access", async () => {
  for (const value of [
    { kind: "cube", ra: 0, dec: 0, size_deg: 0.3, source_url: "https://attacker.invalid/a" },
    { kind: "rgb", cube_id: id, red: 50, green: 1, blue: 2 },
    {
      kind: "difference",
      ra: 0,
      dec: 0,
      size_deg: 0.3,
      channel: 0,
      epoch_a: { start_date: "2026-01-01", end_date: "2026-01-02" },
      epoch_b: { start_date: "2026-02-01", end_date: "2026-02-02" },
    },
    {
      kind: "difference",
      ra: 0,
      dec: 0,
      size_deg: 0.1,
      channel: 0,
      epoch_a: { start_date: "2026-01-01", end_date: "2026-01-03" },
      epoch_b: { start_date: "2026-01-03", end_date: "2026-01-04" },
    },
  ])
    await expect(run(createProduct(submit(value)))).rejects.toMatchObject({ status: 400 });
  await expect(
    run(createProduct(submit({ kind: "cube", ra: 0, dec: 0, size_deg: 0.3 }, "https://other.invalid"))),
  ).rejects.toMatchObject({ status: 403 });
  expect(execute).not.toHaveBeenCalled();
});

test("ready results expose app-owned asset URLs and never expose internal keys", async () => {
  execute.mockImplementation(async () => [product]);
  const result = await run(getProduct(id));
  expect(result.result).toMatchObject({
    kind: "cube",
    assets: {
      "cube.fits": `/api/sky/products/${id}/assets/cube.fits`,
      "channel-000.png": `/api/sky/products/${id}/assets/channel-000.png`,
    },
  });
  expect(result).not.toHaveProperty("object_prefix");
  expect(result).not.toHaveProperty("inventory");
});

test("only declared assets from a ready product resolve to its private prefix", async () => {
  execute.mockImplementation(async (statement: SQL) => {
    expect(dialect.sqlToQuery(statement).sql).toContain("state='ready'");
    return [{ id, object_prefix: `products/${id}/${lease}`, assets: ["cube.fits"] }];
  });
  expect(await run(productAsset(id, "cube.fits"))).toBe(`products/${id}/${lease}/cube.fits`);
  await expect(run(productAsset(id, "../cube.fits"))).rejects.toMatchObject({ status: 404 });
  await expect(run(productAsset(id, "secret.fits"))).rejects.toMatchObject({ status: 404 });
  execute.mockImplementation(async () => [{ id, object_prefix: `products/${lease}/${lease}`, assets: ["cube.fits"] }]);
  await expect(run(productAsset(id, "cube.fits"))).rejects.toMatchObject({ status: 503 });
});

test("completed product IDs are immutable and cannot be retried", async () => {
  execute.mockImplementation(async (statement: SQL) => {
    const text = dialect.sqlToQuery(statement).sql;
    if (text.includes("SELECT id,state,attempts"))
      return [{ id, state: "ready", attempts: 1, version: "2", kind: "cube" }];
    return [];
  });
  await expect(run(retryProduct(submit({}), id))).rejects.toMatchObject({ status: 409 });
  expect(
    execute.mock.calls.some(([statement]) => dialect.sqlToQuery(statement).sql.includes("SET state='queued'")),
  ).toBe(false);
});

test("starting again resets only terminal work while keeping the rolling attempt ledger", async () => {
  const originalDev = process.env.DEV;
  process.env.DEV = "true";
  let state = "limited";
  let resets = 0;
  execute.mockImplementation(async (statement: SQL) => {
    const query = dialect.sqlToQuery(statement);
    if (query.sql.includes("SELECT id,state,attempts")) return [{ id, state, attempts: 3, version: "2", kind: "cube" }];
    if (query.sql.includes("SET state='queued'")) {
      expect(query.sql).toContain("THEN NULL ELSE inventory END");
      expect(query.sql).toContain("THEN '{}'::jsonb ELSE counts END");
      expect(query.sql).toContain("attempt_history=attempt_history ||");
      expect(query.params.filter((value) => value === true)).toHaveLength(4);
      resets += 1;
      state = "queued";
    }
    if (query.sql.includes("SELECT least(")) return [{ slots: 0 }];
    if (query.sql.includes("FROM atlas_product_requests WHERE id="))
      return [{ ...product, state, result: null, assets: [] }];
    return [];
  });
  try {
    await expect(run(retryProduct(submit({}), id))).rejects.toMatchObject({ status: 409 });
    expect((await run(retryProduct(submit({}), id, true))).status).toBe(202);
    expect(resets).toBe(1);
    await expect(run(retryProduct(submit({}), id, true))).rejects.toMatchObject({ status: 409 });
    state = "ready";
    await expect(run(retryProduct(submit({}), id, true))).rejects.toMatchObject({ status: 409 });
  } finally {
    if (originalDev === undefined) delete process.env.DEV;
    else process.env.DEV = originalDev;
  }
});

test("candidate retries use their detector version independently of image products", async () => {
  const originalDev = process.env.DEV;
  process.env.DEV = "true";
  try {
    for (const version of ["2", CANDIDATE_VERSION]) {
      let queued = false;
      execute.mockImplementation(async (statement: SQL) => {
        const query = dialect.sqlToQuery(statement);
        if (query.sql.includes("SELECT id,state,attempts"))
          return [{ id, state: "failed", attempts: 1, kind: "candidates", version }];
        if (query.sql.includes("SET state='queued'")) queued = true;
        if (query.sql.includes("SELECT least(")) return [{ slots: 0 }];
        if (query.sql.includes("FROM atlas_product_requests WHERE id="))
          return [{ ...product, state: "queued", result: null, assets: [] }];
        return [];
      });
      if (version === CANDIDATE_VERSION) expect((await run(retryProduct(submit({}), id))).status).toBe(202);
      else await expect(run(retryProduct(submit({}), id))).rejects.toMatchObject({ status: 409 });
      expect(queued).toBe(version === CANDIDATE_VERSION);
    }
  } finally {
    if (originalDev === undefined) delete process.env.DEV;
    else process.env.DEV = originalDev;
  }
});

test("product admission uses the shared region and product attempt quota", async () => {
  const originalDev = process.env.DEV;
  delete process.env.DEV;
  let quotaRead = false;
  execute.mockImplementation(async (statement: SQL) => {
    const text = dialect.sqlToQuery(statement).sql;
    if (text.includes("WITH events AS MATERIALIZED")) {
      quotaRead = true;
      expect(text).toContain(
        "SELECT attempt_history FROM atlas_region_requests UNION ALL SELECT attempt_history FROM atlas_product_requests",
      );
      const now = Date.now();
      return [
        {
          now_ms: now,
          midnight_ms: now + 86_400_000,
          attempts: Array(100).fill(now),
          client_attempts: [],
          wakes: [],
          client_wakes: [],
        },
      ];
    }
    return [];
  });
  try {
    await expect(run(createProduct(submit({ kind: "cube", ra: 0, dec: 0, size_deg: 0.3 })))).rejects.toMatchObject({
      status: 429,
    });
    expect(quotaRead).toBe(true);
    expect(
      execute.mock.calls.some(([statement]) =>
        dialect.sqlToQuery(statement).sql.includes("INSERT INTO atlas_product_requests"),
      ),
    ).toBe(false);
  } finally {
    if (originalDev === undefined) delete process.env.DEV;
    else process.env.DEV = originalDev;
  }
});

test("candidate jobs require a committed matching inventory before admission", async () => {
  for (const generation of [null, { inventory: { fingerprint: "frozen" }, version: "old" }]) {
    execute.mockImplementation(async (statement: SQL) => {
      const text = dialect.sqlToQuery(statement).sql;
      if (text.includes("SELECT g.inventory")) {
        expect(text).toContain("g.snapshot_ids");
        expect(text).toContain("g.inventory_fingerprint");
        return generation ? [generation] : [];
      }
      return [];
    });
    await expect(
      run(createProduct(submit({ kind: "candidates", request_id: id, generation_id: lease }))),
    ).rejects.toMatchObject({ status: 409 });
    expect(
      execute.mock.calls.some(([statement]) =>
        dialect.sqlToQuery(statement).sql.includes("INSERT INTO atlas_product_requests"),
      ),
    ).toBe(false);
    execute.mockClear();
  }
});

test("candidate admission freezes the selected generation and returns only a public reference", async () => {
  const originalDev = process.env.DEV;
  process.env.DEV = "true";
  const inventory = { fingerprint: "frozen", products: [{ secret: "private source" }] };
  const parameters = { kind: "candidates", request_id: id, generation_id: lease };
  execute.mockImplementation(async (statement: SQL) => {
    const query = dialect.sqlToQuery(statement);
    if (query.sql.includes("SELECT g.inventory")) return [{ inventory, version: PROCESSING_VERSION }];
    if (query.sql.includes("INSERT INTO atlas_product_requests")) {
      expect(query.params).toContain(JSON.stringify(inventory));
      expect(query.params).toContain(CANDIDATE_VERSION);
      return [{ id }];
    }
    if (query.sql.includes("SELECT least(")) return [{ slots: 0 }];
    if (query.sql.includes("FROM atlas_product_requests WHERE id="))
      return [{ ...product, parameters, state: "queued", result: null, assets: [] }];
    return [];
  });
  try {
    const response = await run(createProduct(submit(parameters)));
    expect(response.status).toBe(202);
    const body = await response.json();
    expect(body).toMatchObject({ parameters });
    expect(JSON.stringify(body)).not.toContain("private source");
    expect(body).not.toHaveProperty("inventory");
  } finally {
    if (originalDev === undefined) delete process.env.DEV;
    else process.env.DEV = originalDev;
  }
  execute.mockImplementation(async () => [
    { ...product, parameters, result: { ...parameters, run_id: id }, assets: [] },
  ]);
  expect((await run(getProduct(id))).result).toEqual({ ...parameters, run_id: id });
  execute.mockImplementation(async () => [
    { ...product, parameters, result: { ...parameters, generation_id: id, run_id: id }, assets: [] },
  ]);
  await expect(run(getProduct(id))).rejects.toMatchObject({ status: 502 });
});
