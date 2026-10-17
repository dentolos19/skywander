import { afterAll, afterEach, expect, spyOn, test } from "bun:test";

import { AwsClient } from "aws4fetch";
import { Effect } from "effect";

await import("./database");
const { env } = await import("cloudflare:workers");
const { readSkyObject, SkyStorage } = await import("../src/lib/sky/manifest.server");
const original = { ...env };
const fetch = spyOn(AwsClient.prototype, "fetch");
afterAll(() => fetch.mockRestore());

afterEach(() => {
  fetch.mockReset();
  for (const key of Object.keys(env)) delete env[key];
  Object.assign(env, original);
});

const read = (key) => {
  Object.assign(env, {
    AWS_ACCESS_KEY_ID: "test",
    AWS_ENDPOINT_URL_S3: "https://storage.example/",
    AWS_REGION: "us-east-1",
    AWS_SECRET_ACCESS_KEY: "test",
  });
  return Effect.runPromise(readSkyObject(key).pipe(Effect.provide(SkyStorage.layer)));
};

test("atlas reads use the dedicated bucket and retain encoded object keys", async () => {
  fetch.mockResolvedValueOnce(new Response("atlas"));
  expect(await (await read("atlas/version/a file.png")).text()).toBe("atlas");
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0][0]).toBe("https://storage.example/atlas/atlas/version/a%20file.png");
});

test("missing atlas assets never read the original bucket", async () => {
  fetch.mockResolvedValueOnce(new Response(null, { status: 404 })).mockResolvedValueOnce(new Response("legacy"));
  const error = await read("atlas/version/properties").catch((error) => error);
  expect(error.status).toBe(404);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0][0]).toBe("https://storage.example/atlas/atlas/version/properties");
});

test("observation assets only read from main", async () => {
  fetch.mockResolvedValueOnce(new Response(null, { status: 404 }));
  const error = await read("sky/date/preview.png").catch((error) => error);
  expect(error.status).toBe(404);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0][0]).toBe("https://storage.example/main/sky/date/preview.png");
});

test("missing atlas assets keep the unpublished response", async () => {
  fetch.mockImplementation(async () => new Response(null, { status: 404 }));
  const error = await read("atlas/version/properties").catch((error) => error);
  expect(error.status).toBe(404);
  expect(fetch).toHaveBeenCalledTimes(1);
});

test("authorization, service and network failures never fall back", async () => {
  for (const status of [403, 503]) {
    fetch.mockReset().mockResolvedValueOnce(new Response(null, { status }));
    const error = await read("atlas/version/properties").catch((error) => error);
    expect(error.status).toBe(503);
    expect(fetch).toHaveBeenCalledTimes(1);
  }
  fetch.mockReset().mockRejectedValueOnce(new Error("private storage details"));
  const error = await read("atlas/version/properties").catch((error) => error);
  expect(error.status).toBe(503);
  expect(error.message).not.toContain("private storage details");
  expect(fetch).toHaveBeenCalledTimes(1);
});
