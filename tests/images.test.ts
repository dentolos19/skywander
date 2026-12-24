import { afterAll, afterEach, expect, mock, test } from "bun:test";

import { Effect } from "effect";

import { imageUrl } from "../src/lib/images";
import { cachedImage, getObjectImage, getReferenceImage } from "../src/lib/images.server";
import { mockFetch } from "./helpers/http";

const originalFetch = globalThis.fetch;
const originalCaches = globalThis.caches;
const stored = new Map<string, Response>();
const put = mock(async (request: Request, response: Response) => stored.set(request.url, response.clone()));
const open = mock(async (_name: string) => ({
  match: async (request: Request) => stored.get(request.url)?.clone(),
  put,
}));
const fetch = mockFetch(
  async (_request: Parameters<typeof globalThis.fetch>[0]) =>
    new Response("photo", { headers: { "Content-Type": "image/png" } }),
);
Object.assign(globalThis, { fetch, caches: { open } });
afterEach(() => {
  stored.clear();
  fetch.mockClear();
  put.mockClear();
  open.mockClear();
});
afterAll(() => Object.assign(globalThis, { fetch: originalFetch, caches: originalCaches }));

test("Wikimedia tracking parameters are dropped so the proxy accepts thumbnails", async () => {
  const tracked =
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/f/f9/42_Draconis.jpg/500px-42_Draconis.jpg?utm_source=en.wikipedia.org&utm_campaign=parser";
  const proxied = imageUrl(tracked);
  expect(new URL(proxied, "https://skywander.example").searchParams.get("url")).toBe(
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/f/f9/42_Draconis.jpg/500px-42_Draconis.jpg",
  );
  const response = await Effect.runPromise(getObjectImage(new Request(new URL(proxied, "https://skywander.example"))));
  expect(response.status).toBe(200);
  expect(imageUrl("https://example.org/a.png?x=1")).toContain(encodeURIComponent("?x=1"));
});

test("live object photos and reference tiles share the images cache", async () => {
  const photo = new Request(
    new URL(imageUrl("https://upload.wikimedia.org/wikipedia/commons/example.png"), "https://skywander.example"),
  );
  const reference = new Request("https://skywander.example/api/sky/reference/Norder0/Dir0/Npix0.jpg");
  for (const load of [() => getObjectImage(photo), () => getReferenceImage(reference, "Norder0/Dir0/Npix0.jpg")]) {
    const first = await Effect.runPromise(load());
    expect(first.headers.get("X-Image-Cache")).toBe("MISS");
    const second = await Effect.runPromise(load());
    expect(second.headers.get("X-Image-Cache")).toBe("HIT");
    expect(await second.text()).toBe("photo");
  }
  expect(open.mock.calls.every(([name]) => name === "images")).toBe(true);
  expect(fetch).toHaveBeenCalledTimes(2);
});

test("remote image addresses cannot target arbitrary hosts or escape the survey path", async () => {
  for (const source of [
    "https://private.example/a.png",
    "http://upload.wikimedia.org/wikipedia/a.png",
    "https://upload.wikimedia.org.evil.example/wikipedia/a.png",
    "https://upload.wikimedia.org/wikipedia/../outside.png",
  ]) {
    const error = await Effect.runPromise(
      getObjectImage(new Request(new URL(imageUrl(source), "https://skywander.example"))),
    ).catch((e) => e);
    expect(error.status).toBe(400);
  }
  const error = await Effect.runPromise(
    getReferenceImage(new Request("https://skywander.example"), "../private.png"),
  ).catch((e) => e);
  expect(error.status).toBe(404);
  expect(fetch).not.toHaveBeenCalled();
});

test("metadata, failed responses and private images do not enter the images cache", async () => {
  for (const response of [
    new Response("metadata"),
    new Response("error", { status: 500 }),
    new Response("private", { headers: { "Content-Type": "image/png", "Cache-Control": "private" } }),
  ]) {
    await Effect.runPromise(cachedImage(new Request("https://skywander.example/asset"), Effect.succeed(response)));
  }
  expect(put).not.toHaveBeenCalled();
});
