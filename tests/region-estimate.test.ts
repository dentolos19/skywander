import { afterEach, expect, test } from "bun:test";

import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import "./container";
import { execute, run } from "./database";

const { estimateRegion } = await import("../src/lib/atlas/regions.server");
const params = () => new URLSearchParams({ ra: "331", dec: "-56", size_deg: "0.3", coverage: "1" });
const dialect = new PgDialect();
const index = { complete: false, published: 1, partitions: 50, updated_at: "2026-11-15T00:00:00Z" };
const sample = { t_min: 61279.25, em_min: 7.0e-7, em_max: 1.12e-6 };
afterEach(() => execute.mockReset());

function answer(status = index, observations: unknown[] = [sample]) {
  execute.mockImplementation(async (statement: SQL) => {
    const text = dialect.sqlToQuery(statement).sql;
    if (text.includes("spherex_index_status")) return [status];
    if (text.includes("spherex_search")) return observations;
    return [];
  });
}

test("geometry is validated before any database work", async () => {
  await expect(
    run(estimateRegion(new URLSearchParams({ coverage: "1", ra: "331", dec: "-56", size_deg: "2" }))),
  ).rejects.toThrow("Enter valid region");
  expect(execute).not.toHaveBeenCalled();
});
test("availability reads indexed metadata and discloses incomplete coverage", async () => {
  answer();
  const result = await run(estimateRegion(params()));
  expect(result).toMatchObject({ coverage: { index, dates: [{ date: "2026-08-27" }] } });
  const statements = execute.mock.calls.map(([statement]) => dialect.sqlToQuery(statement));
  expect(statements.some((s) => s.sql.includes("spherex_search"))).toBe(true);
  expect(statements.some((s) => s.sql.includes("advisory"))).toBe(false);
});
test("an unfinished index never reports no observations", async () => {
  answer({ ...index, published: 0 }, []);
  await expect(run(estimateRegion(params()))).rejects.toThrow("still building");
  answer(index, []);
  await expect(run(estimateRegion(params()))).rejects.toThrow("does not establish absent coverage");
  answer({ ...index, complete: true }, []);
  expect(await run(estimateRegion(params()))).toMatchObject({ coverage: { dates: [], index: { complete: true } } });
});
test("oversized indexed inventories are rejected instead of truncated", async () => {
  answer(index, Array(50001).fill(sample));
  await expect(run(estimateRegion(params()))).rejects.toThrow("Too many indexed observations");
});
test("an exact cached request bypasses the observation index", async () => {
  execute.mockImplementation(async (statement: SQL) => {
    expect(dialect.sqlToQuery(statement).sql).toContain("WHERE request_hash=");
    return [{ id: "67492453-5123-59c7-9634-7862b563242b" }];
  });
  expect(
    await run(
      estimateRegion(
        new URLSearchParams({
          ra: "331",
          dec: "-56",
          size_deg: "0.3",
          start_date: "2026-07-01",
          end_date: "2026-07-02",
          freq: "0.910um",
        }),
      ),
    ),
  ).toEqual({ cached: true, photos: null });
});
