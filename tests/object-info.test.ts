import { expect, test } from "bun:test";

import { Effect, Fiber } from "effect";
import { FetchHttpClient } from "effect/http";

import { mockFetch } from "./helpers/http";

const { articleTitle, getObjectInfo, objectFacts } = await import("../src/lib/sky/object-info");
const { labelObject, SKY_LABELS } = await import("../src/lib/sky/labels");
const galaxy = labelObject(
  "galaxies",
  SKY_LABELS.galaxies.findIndex(([name]) => name.endsWith("M31")),
);
const thumbnail = "https://upload.wikimedia.org/wikipedia/commons/a/a1/Galaxy.jpg";
const summary = {
  type: "standard",
  title: "Andromeda Galaxy",
  description: "Spiral galaxy",
  extract: "A nearby galaxy. It belongs to the Local Group. A third sentence. A fourth sentence.",
  thumbnail: { source: thumbnail },
};
const run = (fetch: typeof globalThis.fetch) =>
  Effect.runPromise(getObjectInfo(galaxy).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch)));

test("maps catalog objects, aliases, and constellation regions to astronomy articles", () => {
  expect(articleTitle(galaxy)).toBe("Messier 31");
  expect(articleTitle({ name: "NGC224", ra: 10.68, dec: 41.26 })).toBe("Messier 31");
  expect(articleTitle({ name: "* alf CMa", ra: 101.287155, dec: -16.716116, type: "Spectroscopic Binary" })).toBe(
    "Sirius (star)",
  );
  expect(articleTitle({ name: "Vega", ra: 279.2347, dec: 38.7837, type: "Star" })).toBe("Vega (star)");
  expect(articleTitle({ name: "Unrelated Source", ra: 101.2872, dec: -16.7161, type: "Quasar" })).toBe(
    "Unrelated Source",
  );
  expect(articleTitle({ name: "Serpens Cauda", ra: 270, dec: -10, type: "Constellation" })).toBe(
    "Serpens (constellation)",
  );
  expect(objectFacts(galaxy)).toContainEqual(["Catalog", "M31"]);
  expect(objectFacts(galaxy)).toContainEqual(["Apparent Magnitude", "3.4"]);
  expect(objectFacts({ name: "Orion", ra: 80, dec: 0, type: "Constellation" })).toContainEqual([
    "IAU Abbreviation",
    "Ori",
  ]);
});

test("uses the selected coordinates when catalog stars share a name", () => {
  const index = SKY_LABELS.stars.findIndex(([name, ra]) => name === "Alnair" && ra === 208.8849);
  expect(objectFacts(labelObject("stars", index))).toContainEqual(["Apparent Magnitude", "2.55"]);
});

test("loads plain text and a bounded gallery with per-image source credits", async () => {
  const fetch = mockFetch(async (input, options) => {
    expect(new Headers(options?.headers).has("b3")).toBe(false);
    expect(new Headers(options?.headers).has("traceparent")).toBe(false);
    return Response.json(
      String(input).includes("/summary/")
        ? summary
        : {
            items: Array.from({ length: 6 }, (_, index) => ({
              title: `File:Galaxy${index}.jpg`,
              type: "image",
              showInGallery: true,
              caption: { text: `Galaxy photograph ${index}.`, html: "<script>bad()</script>" },
              srcset: [{ src: `//upload.wikimedia.org/wikipedia/commons/a/a1/Galaxy${index}.jpg`, scale: "1x" }],
            })),
          },
    );
  });
  const result = await run(fetch);
  expect(result).not.toBeNull();
  if (!result) throw new Error("Object information was missing.");
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(result.images).toHaveLength(4);
  expect(result.images[0]).toEqual({
    caption: "Galaxy photograph 0.",
    source: "https://commons.wikimedia.org/wiki/File%3AGalaxy0.jpg",
    url: "https://upload.wikimedia.org/wikipedia/commons/a/a1/Galaxy0.jpg",
  });
  expect(result.summary).not.toContain("fourth");
});

test("keeps the article thumbnail if gallery loading fails and rejects unsafe image URLs", async () => {
  const failure = mockFetch(async (input) =>
    String(input).includes("/summary/") ? Response.json(summary) : new Response("offline", { status: 503 }),
  );
  expect((await run(failure))?.images[0]?.url).toBe(thumbnail);
  const unsafe = mockFetch(async (input) =>
    Response.json(
      String(input).includes("/summary/")
        ? summary
        : {
            items: [
              {
                title: "File:Bad.jpg",
                type: "image",
                showInGallery: true,
                srcset: [{ src: "https://evil.example/photo.jpg", scale: "1x" }],
              },
            ],
          },
    ),
  );
  expect((await run(unsafe))?.images[0]?.url).toBe(thumbnail);
});

test("omits missing, malformed, disambiguation, and unrelated articles", async () => {
  for (const response of [
    new Response("missing", { status: 404 }),
    Response.json({ ...summary, type: "disambiguation" }),
    Response.json({ ...summary, description: "City in a country" }),
    Response.json({ type: "standard", title: 123 }),
    Response.json({ ...summary, thumbnail: { source: "javascript:bad()" } }),
  ]) {
    const fetch = mockFetch(async () => response.clone());
    expect(await run(fetch)).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  }
});

test("interrupting object enrichment aborts its request", async () => {
  let signal: AbortSignal | null | undefined;
  let started: () => void = () => {
    throw new Error("Request did not start.");
  };
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  const fetch = mockFetch((_url, options) => {
    signal = options?.signal;
    started();
    return new Promise<Response>(() => {});
  });
  const fiber = Effect.runFork(getObjectInfo(galaxy).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch)));
  await ready;
  await Effect.runPromise(Fiber.interrupt(fiber));
  expect(signal?.aborted).toBe(true);
});
