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

test("coverage accepts geometry without dates, uses the archive lock, and validates results", async () => {
  const dialect = new PgDialect();
  const statements: string[] = [];
  execute.mockImplementation(async (statement: SQL) => {
    const text = dialect.sqlToQuery(statement).sql;
    statements.push(text);
    if (text.includes("pg_try_advisory_xact_lock")) return [{ acquired: true }];
    return [];
  });
  fetchResponse = () => new Response("t_min,em_min,em_max\n61279.25,7.45e-7,1.11e-6");
  const request = new URLSearchParams({ ra: "311.062882", dec: "39.958969", size_deg: "0.3", coverage: "1" });
  const result = await run(estimateRegion(request));
  expect(result).toMatchObject({ cached: false, photos: null, coverage: { dates: [{ date: "2026-08-27" }] } });
  expect(statements.some((text) => text.includes("WHERE request_hash="))).toBe(false);
  expect(statements.at(-1)).toBe("ROLLBACK");
  fetchResponse = () => new Response("malformed upstream response");
  await expect(run(estimateRegion(request))).rejects.toThrow(
    "IRSA observation availability is temporarily unavailable",
  );
});

test("invalid coverage geometry is rejected before database or archive work", async () => {
  await expect(
    run(estimateRegion(new URLSearchParams({ coverage: "1", ra: "311", dec: "40", size_deg: "2" }))),
  ).rejects.toThrow("Enter valid region coordinates and dates");
  expect(execute).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

test("oversized archive responses are canceled before their whole body is read", async () => {
  const dialect = new PgDialect();
  execute.mockImplementation(async (statement: SQL) =>
    dialect.sqlToQuery(statement).sql.includes("pg_try_advisory_xact_lock") ? [{ acquired: true }] : [],
  );

  for (const coverage of [true, false]) {
    let delivered = 0;
    let canceled = false;
    const chunk = new Uint8Array(1024 * 1024).fill(120);
    fetchResponse = () =>
      new Response(
        new ReadableStream({
          pull(controller) {
            delivered += 1;
            controller.enqueue(chunk);
            if (delivered === 16) controller.close();
          },
          cancel() {
            canceled = true;
          },
        }),
      );
    const request = params();
    if (coverage) request.set("coverage", "1");
    await expect(run(estimateRegion(request))).rejects.toThrow(
      coverage ? "IRSA observation availability is temporarily unavailable" : "Observation estimate is unavailable",
    );
    expect(delivered).toBeLessThan(16);
    expect(canceled).toBe(true);
  }
});

test("a transient archive failure is retried without reporting empty coverage", async () => {
  const dialect = new PgDialect();
  execute.mockImplementation(async (statement: SQL) =>
    dialect.sqlToQuery(statement).sql.includes("pg_try_advisory_xact_lock") ? [{ acquired: true }] : [],
  );
  let attempts = 0;
  fetchResponse = () =>
    ++attempts === 1
      ? new Response("unavailable", { status: 502 })
      : new Response("t_min,em_min,em_max\n61279.25,7.45e-7,1.11e-6");
  const result = await run(
    estimateRegion(new URLSearchParams({ ra: "331", dec: "-56", size_deg: "0.3", coverage: "1" })),
  );
  expect(attempts).toBe(2);
  expect(result).toMatchObject({ coverage: { dates: [{ date: "2026-08-27" }] } });
});
