import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { sql } from "drizzle-orm";
import { Cause, Effect, Exit, Fiber, Schema } from "effect";
import { FetchHttpClient } from "effect/http";
import { TestClock } from "effect/testing";

import { database, end, execute, run } from "./database";
import { mockFetch } from "./http";

const { query } = await import("../src/lib/database/database.server");
const { getJson, preload } = await import("../src/lib/client");
const { DataError } = await import("../src/lib/errors");
const { readAtlasObject, AtlasStorage } = await import("../src/lib/atlas/manifest.server");
const { getMapCatalog } = await import("../src/lib/atlas/map.server");
const { runResponse, atlasRuntime } = await import("../src/lib/atlas/runtime.server");
const Page = Schema.Struct({ observations: Schema.Array(Schema.String), nextCursor: Schema.NullOr(Schema.String) });
const originalBitmap = globalThis.createImageBitmap;
afterAll(() => atlasRuntime.dispose());

beforeEach(() => {
  execute.mockReset();
  end.mockReset();
  end.mockResolvedValue(undefined);
});

afterEach(() => {
  globalThis.createImageBitmap = originalBitmap;
});

test("effects are lazy and interrupted database queries close their connection", async () => {
  execute.mockImplementationOnce(() => new Promise(() => {}));
  const program = query(sql`SELECT id FROM atlas_regions`, Schema.Struct({ id: Schema.String })).pipe(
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

test("a failed region catalog query closes its connection", async () => {
  execute.mockRejectedValueOnce(new Error("private connection details"));
  await expect(run(getMapCatalog("00000000-0000-5000-8000-000000000001"))).rejects.toThrow(
    "observation database did not respond",
  );
  expect(end).toHaveBeenCalledTimes(1);
});

test("malformed database rows fail validation after the connection closes", async () => {
  execute.mockResolvedValueOnce([{ id: 123 }]);
  const error = await run(query(sql`SELECT id FROM atlas_regions`, Schema.Struct({ id: Schema.String }))).catch(
    (error) => error,
  );
  expect(error).toBeInstanceOf(DataError);
  expect(error.status).toBe(502);
  expect(end).toHaveBeenCalledTimes(1);
});

test("connection cleanup failures preserve a successful validated query", async () => {
  execute.mockResolvedValueOnce([{ id: "published-region" }]);
  end.mockRejectedValueOnce(new Error("private connection details"));
  expect(await run(query(sql`SELECT id FROM atlas_regions`, Schema.Struct({ id: Schema.String })))).toEqual([
    { id: "published-region" },
  ]);
  expect(end).toHaveBeenCalledTimes(1);
});

test("connection cleanup failures preserve the original query error", async () => {
  execute.mockRejectedValueOnce(new Error("private query failure"));
  end.mockRejectedValueOnce(new Error("private cleanup failure"));
  const error = await run(query(sql`SELECT id FROM atlas_regions`, Schema.Struct({ id: Schema.String }))).catch(
    (error) => error,
  );
  expect(error).toBeInstanceOf(DataError);
  expect(error.message).toContain("database did not respond");
  expect(error.message).not.toContain("private");
});

test("a stalled catalog query times out and closes its connection", async () => {
  execute.mockImplementationOnce(() => new Promise(() => {}));
  await Effect.runPromise(
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(
        query(sql`SELECT id FROM atlas_regions`, Schema.Struct({ id: Schema.String })).pipe(Effect.provide(database)),
      );
      yield* TestClock.adjust("16 seconds");
      const exit = yield* Fiber.await(fiber);
      expect(Exit.isFailure(exit)).toBe(true);
      expect(JSON.stringify(exit)).toContain("database did not respond");
      expect(end).toHaveBeenCalledTimes(1);
    }).pipe(Effect.provide(TestClock.layer())),
  );
});

test("the overlay client allows its 25-second failover while other reads keep their shorter deadline", async () => {
  let finish!: (response: Response) => void;
  const extended = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  await Effect.runPromise(
    Effect.gen(function* () {
      const ordinary = yield* Effect.forkChild(
        getJson(Page, "https://example.test/ordinary", "Retry.").pipe(
          Effect.provideService(
            FetchHttpClient.Fetch,
            mockFetch(() => new Promise(() => {})),
          ),
        ),
      );
      const overlay = yield* Effect.forkChild(
        getJson(Page, "https://example.test/overlay", "Retry.", "30 seconds").pipe(
          Effect.provideService(
            FetchHttpClient.Fetch,
            mockFetch(() => extended),
          ),
        ),
      );
      yield* TestClock.adjust("26 seconds");
      expect(Exit.isFailure(yield* Fiber.await(ordinary))).toBe(true);
      finish(Response.json({ observations: [], nextCursor: null }));
      expect(yield* Fiber.join(overlay)).toEqual({ observations: [], nextCursor: null });
    }).pipe(Effect.provide(TestClock.layer())),
  );
});

test("HTTP errors retain domain status codes and unexpected defects stay private", async () => {
  const known = await runResponse(Effect.fail(new DataError({ message: "Observation missing.", status: 404 })));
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
      getJson(Page, "https://example.test/observations", "Try again.").pipe(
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
    getJson(Page, "https://example.test/observations", "Try again.").pipe(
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
      Effect.provideService(
        FetchHttpClient.Fetch,
        mockFetch(async () => new Response(new Uint8Array([1]))),
      ),
    ),
  );
  expect(close).toHaveBeenCalledTimes(1);
});

test("aborted HTTP handlers preserve interruption", async () => {
  const controller = new AbortController();
  const pending = runResponse(Effect.never, controller.signal);
  controller.abort();
  await expect(pending).rejects.toThrow();
});
