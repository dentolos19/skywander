import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";

import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

import "./container";
import { execute, run } from "./database";
import { mockFetch } from "./http";

const { estimateRegion } = await import("../src/lib/atlas/regions.server");
const originalFetch = globalThis.fetch;
let fetchResponse = () => new Response("n\n20");
const fetch = mockFetch(async () => fetchResponse());
const params = () =>
  new URLSearchParams({
    ra: "270",
    dec: "66",
    size_deg: "0.3",
    start_date: "2026-07-01",
    end_date: "2026-07-02",
    freq: "0.910um",
  });

beforeAll(() => {
  globalThis.fetch = fetch;
});
afterEach(() => {
  execute.mockReset();
  fetch.mockClear();
});
afterAll(() => {
  globalThis.fetch = originalFetch;
});

test("rejects competing observation estimates without issuing an upstream request", async () => {
  const dialect = new PgDialect();
  const statements: string[] = [];
  execute.mockImplementation(async (statement: SQL) => {
    const text = dialect.sqlToQuery(statement).sql;
    statements.push(text);
    if (text.includes("pg_try_advisory_xact_lock")) return [{ acquired: false }];
    return [];
  });
  fetchResponse = () => new Response("n\n20");
  await expect(run(estimateRegion(params()))).rejects.toThrow("Another observation estimate is in progress");
  expect(fetch).not.toHaveBeenCalled();
  expect(statements.some((statement) => statement === "ROLLBACK")).toBe(true);
});

test("releases the shared estimate lock after an upstream failure", async () => {
  const dialect = new PgDialect();
  const statements: string[] = [];
  execute.mockImplementation(async (statement: SQL) => {
    const text = dialect.sqlToQuery(statement).sql;
    statements.push(text);
    if (text.includes("pg_try_advisory_xact_lock")) return [{ acquired: true }];
    return [];
  });
  fetchResponse = () => new Response("unavailable", { status: 503 });
  await expect(run(estimateRegion(params()))).rejects.toThrow("Observation estimate is unavailable");
  expect(statements.some((statement) => statement === "ROLLBACK")).toBe(true);
});

test("returns a validated upstream count while holding the shared estimate lock", async () => {
  const dialect = new PgDialect();
  const statements: string[] = [];
  execute.mockImplementation(async (statement: SQL) => {
    const text = dialect.sqlToQuery(statement).sql;
    statements.push(text);
    if (text.includes("pg_try_advisory_xact_lock")) return [{ acquired: true }];
    return [];
  });
  fetchResponse = () => {
    expect(statements.some((statement) => statement.includes("pg_try_advisory_xact_lock"))).toBe(true);
    expect(statements.some((statement) => statement === "ROLLBACK")).toBe(false);
    return new Response("n\n20");
  };
  expect(await run(estimateRegion(params()))).toEqual({ cached: false, photos: 20 });
  expect(statements.at(-1)).toBe("ROLLBACK");
});

test("recognizes cached regions without acquiring the estimate lock", async () => {
  const dialect = new PgDialect();
  execute.mockImplementation(async (statement: SQL) => {
    const text = dialect.sqlToQuery(statement).sql;
    if (text.includes("WHERE request_hash=")) return [{ id: "67492453-5123-59c7-9634-7862b563242b" }];
    throw new Error("A cached request must not start an estimate");
  });
  expect(await run(estimateRegion(params()))).toEqual({ cached: true, photos: null });
});
