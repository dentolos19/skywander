import { afterAll, afterEach, expect, mock, test } from "bun:test";

import { Effect } from "effect";

import { getLibraryPreview } from "../src/lib/sky/previews.server";
import { mockFetch } from "./helpers/http";

const originalFetch = globalThis.fetch;
const originalCaches = globalThis.caches;
const stored = new Map<string, Response>();
const put = mock(async (request: Request, response: Response) => {
  stored.set(request.url, response.clone());
});
const open = mock(async () => ({
  match: async (request: Request) => stored.get(request.url)?.clone(),
  put,
}));
const fetch = mockFetch(
  async (_request: Parameters<typeof globalThis.fetch>[0]) =>
    new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 8, 8, 1, 64, 1, 224, 1, 0xff, 0xd9]), {
      headers: { "Content-Type": "image/jpeg" },
    }),
);
Object.assign(globalThis, { fetch, caches: { open } });

afterEach(() => {
  stored.clear();
  fetch.mockClear();
  put.mockClear();
  open.mockClear();
});
afterAll(() => Object.assign(globalThis, { fetch: originalFetch, caches: originalCaches }));

const id = "101.2872_-16.7161_2.jpg";
const load = (url = `https://skywander.example/api/sky/previews/v2/${id}`, previewId = id) =>
  Effect.runPromise(getLibraryPreview(new Request(url), previewId));

test("a cold preview is cached and repeat requests skip the image service", async () => {
  const first = await load();
  expect(first.headers.get("X-Image-Cache")).toBe("MISS");
  expect(open).toHaveBeenCalledWith("images");
  expect(first.headers.get("Cache-Control")).toBe("public, max-age=2592000, immutable");
  const bytes = await first.arrayBuffer();
  const second = await load(`https://skywander.example/api/sky/previews/v2/${id}?ignored=1`);
  expect(second.headers.get("X-Image-Cache")).toBe("HIT");
  expect(await second.arrayBuffer()).toEqual(bytes);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(put).toHaveBeenCalledTimes(1);
  expect(String(fetch.mock.calls[0][0])).toStartWith("https://alasky.cds.unistra.fr/hips-image-services/hips2fits?");
});

test("unknown previews cannot trigger fetches or create cache entries", async () => {
  const error = await load("https://skywander.example/api/sky/previews/v2/unknown.jpg", "unknown.jpg").catch((e) => e);
  expect(error.status).toBe(404);
  expect(fetch).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
});

test("failed, oversized, HTML and placeholder images are not cached", async () => {
  const failures = [
    new Response("failed", { status: 503 }),
    new Response("<html>error</html>", { headers: { "Content-Type": "text/html" } }),
    new Response(new Uint8Array(1_048_577), { headers: { "Content-Type": "image/jpeg" } }),
    new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 8, 8, 0, 150, 0, 200, 1, 0xff, 0xd9]), {
      headers: { "Content-Type": "image/jpeg" },
    }),
  ];
  for (const response of failures) {
    fetch.mockResolvedValueOnce(response.clone()).mockResolvedValueOnce(response);
    const error = await load().catch((e) => e);
    expect(error.status).toBe(502);
    expect(put).not.toHaveBeenCalled();
  }
});

test("a cache write failure still serves the valid image", async () => {
  put.mockRejectedValueOnce(new Error("cache unavailable"));
  const response = await load();
  expect(response.status).toBe(200);
  expect(response.headers.get("X-Image-Cache")).toBe("BYPASS");
});

test("a red-band image stands in for a day while the color service is down", async () => {
  fetch.mockResolvedValueOnce(new Response("unavailable", { status: 404 }));
  const response = await load();
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("public, max-age=86400");
  expect(fetch.mock.calls.map(([source]) => new URL(String(source)).hostname)).toEqual([
    "alasky.cds.unistra.fr",
    "skyview.gsfc.nasa.gov",
  ]);
});
