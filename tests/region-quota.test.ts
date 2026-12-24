import { afterEach, expect, test } from "bun:test";

import "./helpers/container";
import "./helpers/database";
import { type SQL } from "drizzle-orm";
import { SQLiteDialect } from "drizzle-orm/sqlite-core";

import { PROCESSING_QUOTAS, quotaStatus } from "../src/lib/atlas/quotas";
import { execute, run } from "./helpers/database";

const { enforceQuota, getProcessingQuota, quotaError, quotaPolicy } = await import("../src/lib/atlas/regions.server");
const { DataError } = await import("../src/lib/errors");
const { errorResponse: atlasErrorResponse } = await import("../src/lib/http.server");
const enforced = quotaPolicy.enforced;

afterEach(() => {
  execute.mockReset();
  quotaPolicy.enforced = enforced;
});

const now = Date.parse("2026-11-09T12:00:00Z");
const quota = {
  now_ms: now,
  midnight_ms: Date.parse("2026-11-10T00:00:00Z"),
  attempts: [] as number[],
  client_attempts: [] as number[],
  wakes: [] as number[],
  client_wakes: [] as number[],
};

test("processing and recovery quotas retain separate shared and connection windows", () => {
  expect(PROCESSING_QUOTAS).toEqual({ shared: 100, connection: 10, shared_wakes: 200, connection_wakes: 20 });
  const below = {
    ...quota,
    attempts: Array(99).fill(now),
    client_attempts: Array(9).fill(now),
    wakes: Array(199).fill(now),
    client_wakes: Array(19).fill(now),
  };
  expect(quotaError(below, false)).toBeUndefined();
  expect(quotaError(below, true)).toBeUndefined();
  expect(quotaError({ ...below, attempts: Array(100).fill(now) }, false)?.status).toBe(429);
  expect(quotaError({ ...below, client_attempts: Array(10).fill(now) }, false)?.status).toBe(429);
  expect(quotaError({ ...below, wakes: Array(200).fill(now) }, true)?.status).toBe(429);
  expect(quotaError({ ...below, client_wakes: Array(20).fill(now) }, true)?.status).toBe(429);
  const view = quotaStatus(below, true);
  expect(view.shared).toEqual({ used: 99, limit: 100, remaining: 1, retry_at: null });
  expect(view.connection.remaining).toBe(1);
  expect(view.shared_wakes.remaining).toBe(1);
  expect(view.connection_wakes.remaining).toBe(1);
});

test("quota reads are private summaries and do not mutate or reveal admission history", async () => {
  const dialect = new SQLiteDialect();
  execute.mockImplementation(async (statement: SQL) => {
    const text = dialect.sqlToQuery(statement).sql;
    expect(text).not.toMatch(/INSERT|UPDATE|DELETE/);
    expect(text).toContain("atlas_product_requests");
    return [{ ...quota, attempts: Array(100).fill(now), client_attempts: [now] }];
  });
  const result = await run(
    getProcessingQuota(
      new Request("https://example.test/api/sky/processing-quota", { headers: { "CF-Connecting-IP": "192.0.2.1" } }),
    ),
  );
  expect(result.shared.remaining).toBe(0);
  expect(result.shared.retry_at).toBe("2026-11-10T12:00:00.000Z");
  expect(result.connection).toMatchObject({ used: 1, limit: 10, remaining: 9 });
  expect(JSON.stringify(result)).not.toMatch(/192\.0\.2\.1|client_attempts|attempt_history/);
  expect(execute).toHaveBeenCalledTimes(1);
});

test("quota resets at the latest blocking threshold, even after overfilled development history", async () => {
  const attempts = Array.from({ length: 105 }, (_, index) => now - index * 60_000);
  const error = quotaError({ ...quota, attempts, client_attempts: attempts.slice(0, 15) }, false);
  expect(error?.status).toBe(429);
  expect(error?.message).toContain("daily shared region processing limit");
  expect(error?.message).toContain("hourly region processing limit");
  expect(error?.retry_at).toBe("2026-11-10T10:21:00.000Z");
  const response = atlasErrorResponse(error!);
  expect(response.headers.get("Retry-After")).toBe("80460");
  expect(await response.json()).toEqual({ error: error?.message, retry_at: error?.retry_at });

  const older = Array.from({ length: 100 }, (_, index) => now - (23 * 60 + 50) * 60_000 - index * 1000);
  const hourlyLast = quotaError(
    { ...quota, attempts: older, client_attempts: Array.from({ length: 10 }, (_, i) => now - i * 60_000) },
    false,
  );
  expect(hourlyLast?.retry_at).toBe("2026-11-09T12:51:00.000Z");
  const microseconds = attempts.map((time) => time + 0.435);
  expect(quotaError({ ...quota, attempts: microseconds }, false)?.retry_at).toBe("2026-11-10T10:21:00.001Z");
});

test("hourly connection quotas respect UTC digest rotation and wake limits", () => {
  const nearMidnight = Date.parse("2026-11-09T23:50:00Z");
  const wakes = Array.from({ length: 25 }, (_, index) => nearMidnight - index * 60_000);
  const error = quotaError({ ...quota, now_ms: nearMidnight, client_wakes: wakes }, true);
  expect(error?.message).toContain("hourly retry limit");
  expect(error?.retry_at).toBe("2026-11-10T00:00:00.000Z");
  expect(error?.retry_after_seconds).toBe(600);
  const dailyWakes = Array.from({ length: 205 }, (_, index) => nearMidnight - index * 60_000);
  const combined = quotaError({ ...quota, now_ms: nearMidnight, wakes: dailyWakes, client_wakes: wakes }, true);
  expect(combined?.message).toContain("daily shared retry limit");
  expect(combined?.retry_at).toBe("2026-11-10T20:31:00.000Z");
});

test("development bypasses quotas while ordinary errors retain their response shape", async () => {
  quotaPolicy.enforced = false;
  let executed = false;
  await enforceQuota(
    {
      all: async () => {
        executed = true;
        throw new Error("unexpected query");
      },
      batch: async () => {
        executed = true;
        throw new Error("unexpected query");
      },
    },
    "client",
  );
  await enforceQuota(
    {
      all: async () => {
        executed = true;
        throw new Error("unexpected query");
      },
      batch: async () => {
        executed = true;
        throw new Error("unexpected query");
      },
    },
    "client",
    true,
  );
  expect(executed).toBe(false);
  const response = atlasErrorResponse(new DataError({ message: "Missing.", status: 404 }));
  expect(response.headers.get("Retry-After")).toBeNull();
  expect(await response.json()).toEqual({ error: "Missing." });
});
