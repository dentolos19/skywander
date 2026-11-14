import { afterAll, afterEach, expect, spyOn, test } from "bun:test";

import { AwsClient } from "aws4fetch";
import { Effect } from "effect";

await import("./database");
const { env } = await import("cloudflare:workers");
const { readAtlasObject, AtlasStorage } = await import("../src/lib/atlas/manifest.server");
const original = { ...env };
const fetch = spyOn(AwsClient.prototype, "fetch");
afterAll(() => fetch.mockRestore());

afterEach(() => {
  fetch.mockReset();
  for (const key of Object.keys(env)) Reflect.deleteProperty(env, key);
  Object.assign(env, original);
});

const read = (key: string) => {
  Object.assign(env, {
    AWS_ACCESS_KEY_ID: "test",
    AWS_ENDPOINT_URL_S3: "https://storage.example/",
    AWS_REGION: "us-east-1",
    AWS_SECRET_ACCESS_KEY: "test",
  });
  return Effect.runPromise(readAtlasObject(key).pipe(Effect.provide(AtlasStorage.layer)));
};

test("atlas reads use the main bucket and retain encoded object keys", async () => {
  fetch.mockResolvedValueOnce(new Response("image"));
  expect(await (await read("version/a file.png")).text()).toBe("image");
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0][0]).toBe("https://storage.example/main/version/a%20file.png");
});

test("missing atlas assets return 404 without trying another bucket", async () => {
  fetch.mockResolvedValueOnce(new Response(null, { status: 404 }));
  const error = await read("version/properties").catch((error) => error);
  expect(error.status).toBe(404);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0][0]).toBe("https://storage.example/main/version/properties");
});

test("observation assets only read from main", async () => {
  fetch.mockResolvedValueOnce(new Response(null, { status: 404 }));
  const error = await read("sky/date/preview.png").catch((error) => error);
  expect(error.status).toBe(404);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0][0]).toBe("https://storage.example/main/sky/date/preview.png");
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
    fetch.mockResolvedValueOnce(new Response("pixels", { headers: { "Content-Type": "image/png" } }));
    const first = await read("version/exposures/sprite.png");
    expect(first.headers.get("X-Image-Cache")).toBe("MISS");
    const second = await read("version/exposures/sprite.png");
    expect(second.headers.get("X-Image-Cache")).toBe("HIT");
    expect(await second.text()).toBe("pixels");
    expect(namespaces).toEqual(["images", "images"]);
    expect(fetch).toHaveBeenCalledTimes(1);
  } finally {
    Object.assign(globalThis, { caches: originalCaches });
  }
});

test("authorization, service and network failures never fall back", async () => {
  for (const status of [403, 503]) {
    fetch.mockReset().mockResolvedValueOnce(new Response(null, { status }));
    const error = await read("version/properties").catch((error) => error);
    expect(error.status).toBe(503);
    expect(fetch).toHaveBeenCalledTimes(1);
  }
  fetch.mockReset().mockRejectedValueOnce(new Error("private storage details"));
  const error = await read("version/properties").catch((error) => error);
  expect(error.status).toBe(503);
  expect(error.message).not.toContain("private storage details");
  expect(fetch).toHaveBeenCalledTimes(1);
});
