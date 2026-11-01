import { afterAll, afterEach, expect, mock, test } from "bun:test";

import { sql } from "drizzle-orm";
import { Cause, Effect, Exit, Fiber, Schema } from "effect";
import { FetchHttpClient } from "effect/http";

import { database, end, execute, run } from "./database";
import { mockFetch } from "./http";

const { query } = await import("../src/lib/database/database.server");
const { getJson, preload } = await import("../src/lib/atlas/client");
const { AtlasDataError } = await import("../src/lib/atlas/errors");
const { readAtlasObject, AtlasStorage, parseAtlasManifest } = await import("../src/lib/atlas/manifest.server");
const { getMapCatalog } = await import("../src/lib/atlas/map.server");
const { runResponse, atlasRuntime } = await import("../src/lib/atlas/runtime.server");
const { decodeSelection, parseSelection } = await import("../src/lib/atlas/selection");
const { AtlasPage } = await import("../src/lib/atlas/types");
const originalBitmap = globalThis.createImageBitmap;
afterAll(() => atlasRuntime.dispose());

afterEach(() => {
  execute.mockReset();
  end.mockReset();
  end.mockResolvedValue(undefined);
  globalThis.createImageBitmap = originalBitmap;
});

test("effects are lazy and interrupted database queries close their connection", async () => {
  execute.mockImplementationOnce(() => new Promise(() => {}));
  const program = query(sql`SELECT id FROM atlas_observations`, Schema.Struct({ id: Schema.String })).pipe(
    Effect.provide(database),
  );
  expect(execute).not.toHaveBeenCalled();
  const fiber = Effect.runFork(program);
  await Effect.runPromise(Fiber.interrupt(fiber));
  const exit = await Effect.runPromise(Fiber.await(fiber));
  expect(Exit.isFailure(exit) && Cause.hasInterrupts(exit.cause)).toBe(true);
  expect(end).toHaveBeenCalledTimes(1);
  expect(end).toHaveBeenCalledWith({ timeout: 5 });
});

test("a failed parallel catalog query interrupts its siblings and closes all connections", async () => {
  execute.mockRejectedValueOnce(new Error("private connection details"));
  execute.mockImplementationOnce(() => new Promise(() => {}));
  await expect(run(getMapCatalog())).rejects.toThrow("temporarily unavailable");
  expect(end).toHaveBeenCalledTimes(3);
});

test("malformed database rows fail validation after the connection closes", async () => {
  execute.mockResolvedValueOnce([{ id: 123 }]);
  const error = await run(query(sql`SELECT id FROM atlas_observations`, Schema.Struct({ id: Schema.String }))).catch(
    (error) => error,
  );
  expect(error).toBeInstanceOf(AtlasDataError);
  expect(error.status).toBe(502);
  expect(end).toHaveBeenCalledTimes(1);
});

test("connection cleanup failures still fail the request", async () => {
  execute.mockResolvedValueOnce([]);
  end.mockRejectedValueOnce(new Error("private connection details"));
  await expect(
    run(query(sql`SELECT id FROM atlas_observations`, Schema.Struct({ id: Schema.String }))),
  ).rejects.toThrow("temporarily unavailable");
});

test("selection schemas retain empty parameter handling and reject invalid pairs", async () => {
  expect(parseSelection({ region: "", freq: undefined, unrelated: "ignored" })).toEqual({});
  const response = await runResponse(decodeSelection({ frameA: "unsafe" }).pipe(Effect.map(Response.json)));
  expect(response.status).toBe(400);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(await response.json()).toEqual({ error: "Invalid atlas selection." });
});

test("HTTP errors retain domain status codes and unexpected defects stay private", async () => {
  const known = await runResponse(Effect.fail(new AtlasDataError({ message: "Observation missing.", status: 404 })));
  expect(known.status).toBe(404);
  const unexpected = await runResponse(Effect.die(new Error("private storage credentials")));
  expect(unexpected.status).toBe(503);
  expect(JSON.stringify(await unexpected.json())).not.toContain("private");
});

test("storage can be substituted without opening a network connection", async () => {
  const read = mock((key: string) => Effect.succeed(new Response(key)));
  const response = await runResponse(
    readAtlasObject("sky/test/preview.png").pipe(Effect.provideService(AtlasStorage, { read })),
  );
  expect(await response.text()).toBe("sky/test/preview.png");
  expect(read).toHaveBeenCalledWith("sky/test/preview.png");
});

test("browser HTTP responses are schema checked and failures retain the UI message", async () => {
  const fetch = mockFetch(async () => Response.json({ observations: [], nextCursor: null }));
  const load = () =>
    Effect.runPromise(
      getJson(AtlasPage, "https://example.test/observations", "Try again.").pipe(
        Effect.provideService(FetchHttpClient.Fetch, fetch),
      ),
    );
  expect(await load()).toEqual({ observations: [], nextCursor: null });
  fetch.mockResolvedValueOnce(Response.json({ observations: "invalid", nextCursor: null }));
  await expect(load()).rejects.toThrow("Try again.");
  fetch.mockResolvedValueOnce(new Response("unavailable", { status: 503 }));
  await expect(load()).rejects.toThrow("Try again.");
});

test("interrupting browser requests aborts fetch", async () => {
  let signal: AbortSignal | null | undefined;
  const fetch = mockFetch((_url, options) => {
    signal = options?.signal;
    return new Promise<Response>(() => {});
  });
  const fiber = Effect.runFork(
    getJson(AtlasPage, "https://example.test/observations", "Try again.").pipe(
      Effect.provideService(FetchHttpClient.Fetch, fetch),
    ),
  );
  await Promise.resolve();
  await Effect.runPromise(Fiber.interrupt(fiber));
  expect(signal?.aborted).toBe(true);
});

test("preloaded image bitmaps close after decoding", async () => {
  const close = mock(() => {});
  globalThis.createImageBitmap = mock(async () => ({ width: 1, height: 1, close }));
  await Effect.runPromise(
    preload("https://example.test/tile.png").pipe(
      Effect.provideService(FetchHttpClient.Fetch, mockFetch(async () => new Response(new Uint8Array([1])))),
    ),
  );
  expect(close).toHaveBeenCalledTimes(1);
});

test("invalid manifests fail in the typed error channel", async () => {
  const error = await Effect.runPromise(parseAtlasManifest({ version: "1", frames: [] })).catch((error) => error);
  expect(error).toBeInstanceOf(AtlasDataError);
  expect(error.status).toBe(502);
});

test("aborted HTTP handlers preserve interruption", async () => {
  const controller = new AbortController();
  const pending = runResponse(Effect.never, controller.signal);
  controller.abort();
  await expect(pending).rejects.toThrow();
});
