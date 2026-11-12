import { afterEach, expect, test } from "bun:test";

import "./container";
import "./database";

const { enforceQuota, quotaError } = await import("../src/lib/atlas/regions.server");
const { AtlasDataError } = await import("../src/lib/atlas/errors");
const { atlasErrorResponse } = await import("../src/lib/atlas/runtime.server");
const originalDev = process.env.DEV;

afterEach(() => {
  if (originalDev === undefined) delete process.env.DEV;
  else process.env.DEV = originalDev;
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

test("quota resets at the latest blocking threshold, even after overfilled development history", async () => {
  const attempts = Array.from({ length: 15 }, (_, index) => now - index * 60_000);
  const error = quotaError({ ...quota, attempts, client_attempts: attempts.slice(0, 5) }, false);
  expect(error?.status).toBe(429);
  expect(error?.message).toContain("daily shared region processing limit");
  expect(error?.message).toContain("hourly region processing limit");
  expect(error?.retry_at).toBe("2026-11-10T11:51:00.000Z");
  const response = atlasErrorResponse(error!);
  expect(response.headers.get("Retry-After")).toBe("85860");
  expect(await response.json()).toEqual({ error: error?.message, retry_at: error?.retry_at });

  const older = Array.from({ length: 10 }, (_, index) => now - (23 * 60 + 50 + index) * 60_000);
  const hourlyLast = quotaError(
    { ...quota, attempts: older, client_attempts: [now, now - 60_000, now - 120_000] },
    false,
  );
  expect(hourlyLast?.retry_at).toBe("2026-11-09T12:58:00.000Z");
  const microseconds = attempts.map((time) => time + 0.435);
  expect(quotaError({ ...quota, attempts: microseconds }, false)?.retry_at).toBe("2026-11-10T11:51:00.001Z");
});

test("hourly connection quotas respect UTC digest rotation and wake limits", () => {
  const nearMidnight = Date.parse("2026-11-09T23:50:00Z");
  const wakes = Array.from({ length: 7 }, (_, index) => nearMidnight - index * 60_000);
  const error = quotaError({ ...quota, now_ms: nearMidnight, client_wakes: wakes }, true);
  expect(error?.message).toContain("hourly retry limit");
  expect(error?.retry_at).toBe("2026-11-10T00:00:00.000Z");
  expect(error?.retry_after_seconds).toBe(600);
  const dailyWakes = Array.from({ length: 25 }, (_, index) => nearMidnight - index * 60_000);
  const combined = quotaError({ ...quota, now_ms: nearMidnight, wakes: dailyWakes, client_wakes: wakes }, true);
  expect(combined?.message).toContain("daily shared retry limit");
  expect(combined?.retry_at).toBe("2026-11-10T23:31:00.000Z");
});

test("development bypasses quotas while ordinary errors retain their response shape", async () => {
  process.env.DEV = "true";
  let executed = false;
  await enforceQuota(
    {
      execute: async () => {
        executed = true;
        throw new Error("unexpected query");
      },
    },
    "client",
  );
  await enforceQuota(
    {
      execute: async () => {
        executed = true;
        throw new Error("unexpected query");
      },
    },
    "client",
    true,
  );
  expect(executed).toBe(false);
  const response = atlasErrorResponse(new AtlasDataError({ message: "Missing.", status: 404 }));
  expect(response.headers.get("Retry-After")).toBeNull();
  expect(await response.json()).toEqual({ error: "Missing." });
});
