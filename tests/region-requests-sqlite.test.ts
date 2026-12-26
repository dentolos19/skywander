import { afterEach, expect, test } from "bun:test";

import { Effect } from "effect";

import "./helpers/container";
import { layer, sqlite } from "./helpers/sqlite";

const { env } = await import("cloudflare:workers");
const { cancelRegion, createRegion, getRegionRequest, quotaPolicy, requeueRegion } =
  await import("../src/lib/atlas/regions.server");
const { PROCESSING_VERSION } = await import("../src/lib/atlas/regions");

const wakes: string[] = [];
Object.assign(env, {
  OBSERVATORY: {
    idFromName: (name: string) => name,
    get: (name: string) => ({ wake: async () => void wakes.push(name) }),
  },
});
afterEach(() => {
  wakes.length = 0;
  quotaPolicy.enforced = false;
});

const input = {
  ra: 248.1675,
  dec: 66.755,
  size_deg: 0.3,
  start_date: "2026-08-27",
  end_date: "2026-09-02",
  freq: "0.910um",
};
const submit = (ip = "203.0.113.1", body: object = input) =>
  new Request("https://example.com/api/sky/regions", {
    method: "POST",
    headers: { Origin: "https://example.com", "Content-Type": "application/json", "CF-Connecting-IP": ip },
    body: JSON.stringify(body),
  });

test("region requests persist through SQLite and reuse repeated submissions", async () => {
  const database = sqlite();
  const run = <A, E>(effect: Effect.Effect<A, E, never>) => Effect.runPromise(effect);
  const provide = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(Effect.provide(layer(database))) as Effect.Effect<A, E, never>;

  const created = await run(provide(createRegion(submit())));
  expect(created.status).toBe(202);
  const body = (await created.json()) as { id: string; state: string; parameters: { processing_version: string } };
  expect(body.state).toBe("queued");
  expect(body.parameters.processing_version).toBe(PROCESSING_VERSION);
  expect(wakes).toEqual(["region-0"]);

  const repeated = (await (await run(provide(createRegion(submit())))).json()) as { id: string };
  expect(repeated.id).toBe(body.id);
  expect(database.query("SELECT count(*) AS n FROM atlas_region_requests").get()).toEqual({ n: 1 });
  expect(database.query("SELECT count(*) AS n FROM atlas_locks").get()).toEqual({ n: 0 });

  const row = database.query("SELECT attempt_history, created_at FROM atlas_region_requests").get() as {
    attempt_history: string;
    created_at: string;
  };
  expect(row.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  expect(JSON.parse(row.attempt_history)).toEqual([{ at: expect.stringMatching(/Z$/), client: expect.any(String) }]);

  const upper = await run(provide(getRegionRequest(body.id.toUpperCase())));
  expect(upper.id).toBe(body.id);

  const canceled = await run(provide(cancelRegion(submit(), body.id)));
  expect(((await canceled.json()) as { state: string }).state).toBe("canceled");

  const retried = await run(provide(requeueRegion(submit(), body.id, false)));
  expect(((await retried.json()) as { state: string }).state).toBe("queued");
  const history = database.query("SELECT json_array_length(attempt_history) AS n FROM atlas_region_requests").get();
  expect(history).toEqual({ n: 2 });
});

test("processing quotas count attempts stored in SQLite", async () => {
  const database = sqlite();
  quotaPolicy.enforced = true;
  const provide = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(Effect.provide(layer(database))) as Effect.Effect<A, E, never>;
  for (let day = 1; day <= 10; day++)
    await Effect.runPromise(
      provide(createRegion(submit("203.0.113.2", { ...input, end_date: `2026-08-${27 + (day % 3)}`, ra: day }))),
    );
  const error = await Effect.runPromise(provide(createRegion(submit("203.0.113.2", { ...input, ra: 99 })))).catch(
    (error) => error,
  );
  expect(error.status).toBe(429);
  expect(error.message).toContain("hourly region processing limit");
  const other = await Effect.runPromise(provide(createRegion(submit("203.0.113.3", { ...input, ra: 99 }))));
  expect(other.status).toBe(202);
});
