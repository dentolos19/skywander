import { afterEach, beforeEach, expect, mock, test } from "bun:test";

import type { SQL } from "drizzle-orm";
import { SQLiteDialect } from "drizzle-orm/sqlite-core";
import { Effect } from "effect";
import { FetchHttpClient } from "effect/http";
import "./helpers/container";
import { execute, run as runDatabase } from "./helpers/database";
const run: typeof runDatabase = (effect) =>
  runDatabase(effect.pipe(Effect.provideService(FetchHttpClient.Fetch, globalThis.fetch)));
import { mockFetch } from "./helpers/http";

const { estimateRegion } = await import("../src/lib/atlas/regions.server");
const params = () => new URLSearchParams({ ra: "331", dec: "-56", size_deg: "0.3", coverage: "1" });
const dialect = new SQLiteDialect();
const index = { complete: false, published: 1, partitions: 50, updated_at: "2026-11-15T00:00:00Z" };
const sample = { t_min: 61279.25, em_min: 7.0e-7, em_max: 1.12e-6 };
const originalFetch = globalThis.fetch;
beforeEach(() => {
  globalThis.fetch = mockFetch(async () => new Response("unavailable", { status: 503 }));
});
afterEach(() => {
  execute.mockReset();
  globalThis.fetch = originalFetch;
});

function answer(status = index, observations: Record<string, unknown>[] = [sample]) {
  execute.mockImplementation(async (statement: SQL) => {
    const text = dialect.sqlToQuery(statement).sql;
    if (text.includes("FROM spherex_partitions")) return [{ ...status, complete: Number(status.complete) }];
    if (text.includes("spherex_observation_bounds")) return observations;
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
  expect(result).toMatchObject({ coverage: { source: "index", index, dates: [{ date: "2026-08-27" }] } });
  const statements = execute.mock.calls.map(([statement]) => dialect.sqlToQuery(statement));
  expect(statements.some((s) => s.sql.includes("spherex_observation_bounds"))).toBe(true);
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

test("live availability succeeds without any index records", async () => {
  globalThis.fetch = mockFetch(async () => new Response("t_min,em_min,em_max\n61279.25,0.0000007,0.00000112"));
  const result = await run(estimateRegion(params()));
  expect(result).toMatchObject({ coverage: { dates: [{ date: "2026-08-27" }] } });
  expect(execute).not.toHaveBeenCalled();
});
test("valid live empty coverage does not use the index", async () => {
  globalThis.fetch = mockFetch(async () => new Response("t_min,em_min,em_max\n"));
  expect(await run(estimateRegion(params()))).toMatchObject({ coverage: { dates: [] } });
  expect(execute).not.toHaveBeenCalled();
});

test("scoped availability validates custom ranges and queries matching detectors on either provider", async () => {
  const input = params();
  input.set("freq", "4.420-5.000um");
  let adql = "";
  globalThis.fetch = mockFetch(async (request) => {
    adql = new URL(request instanceof Request ? request.url : String(request)).searchParams.get("QUERY") ?? "";
    return new Response("t_min,em_min,em_max\n61279.25,0.00000442,0.000005");
  });
  expect(await run(estimateRegion(input))).toMatchObject({
    coverage: {
      freq: "4.420-5.000um",
      dates: [{ date: "2026-08-27", wavelengths: [{ freq: "4.420-5.000um", photos: 1 }] }],
    },
  });
  expect(adql).not.toContain("SPHEREx-D1");
  expect(Number(adql.match(/\bem_min<=([\d.eE+-]+)/)?.[1])).toBeCloseTo(5e-6, 14);
  globalThis.fetch = mockFetch(async () => new Response("unavailable", { status: 503 }));
  answer(index, [{ ...sample, em_min: 4.42e-6, em_max: 5e-6 }]);
  expect(await run(estimateRegion(input))).toMatchObject({
    coverage: { freq: "4.420-5.000um", source: "index", dates: [{ date: "2026-08-27" }] },
  });
  const statements = execute.mock.calls.map(([statement]) => dialect.sqlToQuery(statement));
  const search = statements.find((statement) => statement.sql.includes("spherex_observation_bounds"));
  expect(search?.sql).not.toContain("detector=1");
  expect(search?.params).toContain(4.42);
  expect(search?.params).toContain(5);
  execute.mockReset();
  input.set("freq", "5.000-0.750um");
  await expect(run(estimateRegion(input))).rejects.toThrow("Enter valid region");
  expect(execute).not.toHaveBeenCalled();
});
test("malformed live coverage falls back without accepting false emptiness", async () => {
  globalThis.fetch = mockFetch(async () => new Response("<html>temporarily unavailable</html>"));
  answer();
  expect(await run(estimateRegion(params()))).toMatchObject({
    coverage: { source: "index", index, dates: [{ date: "2026-08-27" }] },
  });
});
test("live counts bypass the index and failed counts use it", async () => {
  answer();
  const input = new URLSearchParams({
    ra: "331",
    dec: "-56",
    size_deg: "0.3",
    start_date: "2026-07-01",
    end_date: "2026-07-02",
    freq: "0.910um",
  });
  globalThis.fetch = mockFetch(async () => new Response("n\n12"));
  expect(await run(estimateRegion(input))).toMatchObject({ photos: 12 });
  globalThis.fetch = mockFetch(async () => new Response("n\ninvalid"));
  answer(index, [{ n: 4 }]);
  expect(await run(estimateRegion(input))).toMatchObject({ photos: 4 });
});

test("live photo counts filter by the selected wavelength in meters", async () => {
  for (const [freq, low, high] of [
    ["0.910um", 0.9075e-6, 0.9125e-6],
    ["0.931um", 0.9285e-6, 0.9335e-6],
    ["4.420-5.000um", 4.42e-6, 5e-6],
    ["0.800-1.050um", 0.8e-6, 1.05e-6],
  ] as const) {
    let adql = "";
    globalThis.fetch = mockFetch(async (request) => {
      const url = request instanceof Request ? request.url : String(request);
      adql = new URL(url).searchParams.get("QUERY") ?? "";
      return new Response("n\n12");
    });
    answer();
    const result = await run(
      estimateRegion(
        new URLSearchParams({
          ra: "331",
          dec: "-56",
          size_deg: "0.3",
          start_date: "2026-07-01",
          end_date: "2026-07-02",
          freq,
        }),
      ),
    );
    expect(result).toMatchObject({ photos: 12 });
    expect(adql).not.toContain("SPHEREx-D1");
    const lower = adql.match(/\bem_max>=([\d.eE+-]+)/);
    const upper = adql.match(/\bem_min<=([\d.eE+-]+)/);
    expect(lower).not.toBeNull();
    expect(upper).not.toBeNull();
    expect(Number(lower?.[1])).toBeCloseTo(low, 14);
    expect(Number(upper?.[1])).toBeCloseTo(high, 14);
    expect(adql).toMatch(/\bt_min>=\d+(?:\.\d+)? AND t_min<\d+(?:\.\d+)?/);
  }
});

test("outside searches are limited per visitor, and a limited request never reaches NASA or the index", async () => {
  const search = mockFetch(async () => new Response("t_min,em_min,em_max\n"));
  globalThis.fetch = search;
  const { env } = await import("cloudflare:workers");
  const { Route } = await import("../src/routes/api/sky/region-estimate");
  const handlers = Route.options.server?.handlers as Record<
    string,
    (context: { request: Request }) => Promise<Response>
  >;
  const ask = (input: URLSearchParams) =>
    handlers.GET({
      request: new Request(`https://skywander.dennise.me/api/sky/region-estimate?${input}`, {
        headers: { "CF-Connecting-IP": "203.0.113.7" },
      }),
    });
  const limit = mock(async () => ({ success: false }));
  const statement = { bind: () => statement, all: async () => ({ meta: {}, results: [] }) };
  Object.assign(env, { DATABASE: { prepare: () => statement }, REQUEST_LIMIT: { limit } });
  try {
    const dates = new URLSearchParams({ start_date: "2026-07-01", end_date: "2026-07-02", freq: "0.910um" });
    const count = new URLSearchParams([...params(), ...dates]);
    count.delete("coverage");
    for (const input of [params(), count]) {
      const response = await ask(input);
      expect(response.status).toBe(429);
      expect(response.headers.get("Retry-After")).toBe("60");
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      expect(await response.json()).toEqual({
        error: "Too many observation availability requests. Wait a minute and retry.",
      });
    }
    expect(limit).toHaveBeenCalledTimes(2);
    expect(search).not.toHaveBeenCalled();

    // Saved regions are answered from the database, so they do not use up the allowance.
    const cached = params();
    cached.set("cached", "1");
    cached.set("freq", "0.910um");
    expect((await ask(cached)).status).toBe(200);
    // Neither does a request that is refused before any search.
    expect((await ask(new URLSearchParams({ coverage: "1", ra: "x" }))).status).toBe(400);
    expect(limit).toHaveBeenCalledTimes(2);

    limit.mockResolvedValue({ success: true });
    expect((await ask(params())).status).toBe(200);
    expect(search).toHaveBeenCalledTimes(1);
  } finally {
    for (const name of ["DATABASE", "REQUEST_LIMIT"]) Reflect.deleteProperty(env, name);
  }
});
