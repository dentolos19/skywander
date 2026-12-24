import { expect, test } from "bun:test";

import { Effect } from "effect";
import { FetchHttpClient } from "effect/http";

import { lookupName, normalizeName } from "../src/lib/sky/lookup.server";
import { mockFetch } from "./helpers/http";

const lookup = (name: string, reply: () => Promise<Response>) => {
  const fetch = mockFetch(async (_url: Parameters<typeof globalThis.fetch>[0]) => reply());
  return {
    fetch,
    result: Effect.runPromise(lookupName(name).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch))),
  };
};

test("names are trimmed, folded to one cache key, and bounded", async () => {
  await expect(Effect.runPromise(normalizeName("  NGC   6543 "))).resolves.toBe("ngc 6543");
  for (const name of [null, "", "   ", "x".repeat(101), "a\u0000b"])
    await expect(Effect.runPromise(normalizeName(name))).rejects.toThrow("Enter a celestial object name.");
});

test("a name is sent as data in one fixed MAST request", async () => {
  const name = 'ngc 6543","service":"Other';
  const { fetch, result } = lookup(name, async () =>
    Response.json({ resolvedCoordinate: [{ ra: 269.639, decl: 66.633, canonicalName: "NGC 6543" }], status: "" }),
  );
  await expect(result).resolves.toEqual({ ra: 269.639, dec: 66.633 });
  const url = new URL(String(fetch.mock.calls[0][0]));
  expect(url.origin + url.pathname).toBe("https://mast.stsci.edu/api/v0/invoke");
  expect(JSON.parse(url.searchParams.get("request")!)).toEqual({
    service: "Mast.Name.Lookup",
    params: { input: name, format: "json" },
  });
});

test("an unknown name is an answer, while a broken reply is a failure", async () => {
  await expect(
    lookup("nothing", async () => Response.json({ resolvedCoordinate: [], status: "" })).result,
  ).resolves.toBeNull();
  for (const reply of [
    () => new Response("down", { status: 503 }),
    () => Response.redirect("https://example.test/", 302),
    () => new Response("<html>"),
    () => new Response("x".repeat(70_000)),
  ])
    await expect(lookup("sirius", async () => reply()).result).rejects.toThrow("lookup service is unavailable");
  await expect(
    lookup("sirius", async () => Response.json({ resolvedCoordinate: [{ ra: 400, decl: 0 }] })).result,
  ).rejects.toThrow("invalid position");
});
