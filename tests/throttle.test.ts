import { expect, mock, test } from "bun:test";

import { env } from "cloudflare:workers";
import { DateTime, Effect, Exit } from "effect";

import { clientKey, digest, requireWithinLimit } from "../src/lib/http.server";

const request = (ip?: string) =>
  new Request("https://skywander.dennise.me/api/sky/spectrum", { headers: ip ? { "CF-Connecting-IP": ip } : {} });

test("an allowed request passes and is keyed by a hash of the client address, never the address itself", async () => {
  const limit = mock(async (_options: { key: string }) => ({ success: true }));
  await Effect.runPromise(requireWithinLimit({ limit }, request("203.0.113.7"), 60, "spectrum"));
  const key = limit.mock.calls[0][0].key;
  expect(key).toMatch(/^[0-9a-f]{64}$/);
  expect(key).not.toContain("203.0.113.7");
  await Effect.runPromise(requireWithinLimit({ limit }, request("203.0.113.7"), 60, "spectrum"));
  expect(limit.mock.calls[1][0].key).toBe(key);
  await Effect.runPromise(requireWithinLimit({ limit }, request("203.0.113.8"), 60, "spectrum"));
  expect(limit.mock.calls[2][0].key).not.toBe(key);
  // Looking up names must not use up the same visitor's spectrum allowance.
  await Effect.runPromise(requireWithinLimit({ limit }, request("203.0.113.7"), 60, "object lookup"));
  expect(limit.mock.calls[3][0].key).not.toBe(key);
});

test("a stored visitor key changes daily and cannot be worked out without the secret key", async () => {
  const day = DateTime.makeUnsafe("2026-12-24T10:00:00Z");
  const key = await clientKey(request("203.0.113.7"), day);
  expect(key).toMatch(/^[0-9a-f]{64}$/);
  expect(await clientKey(request("203.0.113.7"), DateTime.makeUnsafe("2026-12-24T23:59:59Z"))).toBe(key);
  expect(await clientKey(request("203.0.113.7"), DateTime.makeUnsafe("2026-12-25T00:00:00Z"))).not.toBe(key);
  expect(await clientKey(request("203.0.113.8"), day)).not.toBe(key);
  // Anyone could hash every address this way.
  expect(key).not.toBe(await digest("2026-12-24:203.0.113.7"));

  const secret = env.ADDRESS_KEY;
  try {
    Object.assign(env, { ADDRESS_KEY: "another-key" });
    expect(await clientKey(request("203.0.113.7"), day)).not.toBe(key);
    // Without a key, a request fails instead of storing something that can be reversed.
    Object.assign(env, { ADDRESS_KEY: "" });
    await expect(clientKey(request("203.0.113.7"), day)).rejects.toThrow("ADDRESS_KEY");
  } finally {
    Object.assign(env, { ADDRESS_KEY: secret });
  }
});

test("a throttled request fails with 429 and a Retry-After period", async () => {
  const exit = await Effect.runPromiseExit(
    requireWithinLimit({ limit: async () => ({ success: false }) }, request("203.0.113.7"), 60, "spectrum"),
  );
  expect(Exit.isFailure(exit)).toBe(true);
  const error = Exit.isFailure(exit) ? JSON.stringify(exit.cause) : "";
  expect(error).toContain('"status":429');
  expect(error).toContain('"retry_after_seconds":60');
});

test("a missing or failing limiter never blocks a request", async () => {
  await Effect.runPromise(requireWithinLimit(undefined, request(), 60, "spectrum"));
  await Effect.runPromise(
    requireWithinLimit(
      {
        limit: async () => {
          throw new Error("unavailable");
        },
      },
      request(),
      60,
      "spectrum",
    ),
  );
});
