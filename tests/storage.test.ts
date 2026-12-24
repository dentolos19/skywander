import { afterEach, expect, test } from "bun:test";

import { Effect } from "effect";

import { MemoryBucket } from "./helpers/bucket";

await import("./helpers/database");
const { env } = await import("cloudflare:workers");
const { readAsset, AtlasStorage } = await import("../src/lib/atlas/manifest.server");
let bucket = new MemoryBucket();

afterEach(() => {
  bucket = new MemoryBucket();
  Reflect.deleteProperty(env, "BUCKET");
});

const read = (key: string) => {
  Object.assign(env, { BUCKET: bucket.binding() });
  return Effect.runPromise(readAsset(key).pipe(Effect.provide(AtlasStorage.layer)));
};

test("atlas reads come from the bucket with their stored metadata", async () => {
  await bucket.put("version/a file.png", "image", { httpMetadata: { contentType: "image/png" } });
  const response = await read("version/a file.png");
  expect(await response.text()).toBe("image");
  expect(response.headers.get("Content-Type")).toBe("image/png");
  expect(response.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
  expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(bucket.reads).toEqual(["version/a file.png"]);
});

test("missing atlas assets return 404", async () => {
  const error = await read("version/properties").catch((error) => error);
  expect(error.status).toBe(404);
  expect(bucket.reads).toEqual(["version/properties"]);
});

test("a missing bucket binding is a configuration error", async () => {
  const error = await Effect.runPromise(readAsset("version/properties").pipe(Effect.provide(AtlasStorage.layer))).catch(
    (error) => error,
  );
  expect(error.status).toBe(503);
  expect(error.message).toContain("not configured");
});

test("published storage images use images without exposing a signed storage URL", async () => {
  const originalCaches = globalThis.caches;
  let saved: Response | undefined;
  const namespaces: string[] = [];
  Object.assign(globalThis, {
    caches: {
      open: async (name: string) => {
        namespaces.push(name);
        return {
          match: async () => saved?.clone(),
          put: async (_key: Request, response: Response) => {
            saved = response.clone();
          },
        };
      },
    },
  });
  try {
    await bucket.put("version/exposures/sprite.png", "pixels", { httpMetadata: { contentType: "image/png" } });
    const first = await read("version/exposures/sprite.png");
    expect(first.headers.get("X-Image-Cache")).toBe("MISS");
    const second = await read("version/exposures/sprite.png");
    expect(second.headers.get("X-Image-Cache")).toBe("HIT");
    expect(await second.text()).toBe("pixels");
    expect(namespaces).toEqual(["images", "images"]);
    expect(bucket.reads).toEqual(["version/exposures/sprite.png"]);
  } finally {
    Object.assign(globalThis, { caches: originalCaches });
  }
});

test("storage failures hide their cause", async () => {
  bucket.failure = new Error("private storage details");
  const error = await read("version/properties").catch((error) => error);
  expect(error.status).toBe(503);
  expect(error.message).not.toContain("private storage details");
});
