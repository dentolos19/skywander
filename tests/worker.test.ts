import { expect, mock, test } from "bun:test";

import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { Effect, Layer } from "effect";

import "./container";
import type { FakeContainer } from "./container";

const runtime: { WORKER?: unknown } = {};
mock.module("cloudflare:workers", () => ({ env: runtime }));
const { Database } = await import("../src/lib/database/database.server");
const { Worker, refreshIndex, wakeWorker } = await import("../src/lib/atlas/worker");

test("the container supervisor drains outstanding work and stops after idle", async () => {
  const values = new Map<string, unknown>();
  const ctx = {
    async blockConcurrencyWhile<T>(fn: () => Promise<T>) {
      return await fn();
    },
    storage: {
      values,
      async put(key: string, value: unknown) {
        values.set(key, value);
      },
      async get(key: string) {
        return values.get(key);
      },
    },
  };
  const worker = new Worker(
    ctx as never,
    {
      AWS_ACCESS_KEY_ID: "mock",
      AWS_ENDPOINT_URL_S3: "http://127.0.0.1:9090",
      AWS_REGION: "us-east-1",
      AWS_SECRET_ACCESS_KEY: "mock",
      ATLAS_DEV_CA_PEM: "local-ca",
      DATABASE_URL: "postgresql://test:test@localhost:5433/main",
    } as never,
  );
  const fake = worker as unknown as FakeContainer;
  expect(worker.envVars.AWS_ENDPOINT_URL_S3).toBe("http://host.docker.internal:9090/");
  expect(worker.envVars.DATABASE_URL).toBe("postgresql://test:test@host.docker.internal:5433/main");
  expect("ATLAS_DEV_CA_PEM" in worker.envVars).toBe(false);

  await worker.wake();
  expect(values.get("region-watch")).toBe(fake.schedules[0].token);
  await worker.watch(fake.schedules[0]);
  expect(fake.schedules).toHaveLength(2);
  expect(fake.requests).toEqual(["http://localhost/health", "http://localhost/wake"]);
  expect(fake.responses.every((response) => response.bodyUsed)).toBe(true);
  await worker.watch(fake.schedules[1]);
  expect(fake.schedules).toHaveLength(3);
  expect(fake.requests).toEqual(["http://localhost/health", "http://localhost/wake", "http://localhost/health"]);
  fake.health = { busy: false, outstanding: false, next_expiry: null };
  await worker.watch(fake.schedules[2]);
  expect(fake.schedules).toHaveLength(3);
  expect(fake.stops).toBe(1);
  expect(fake.requests).toEqual([
    "http://localhost/health",
    "http://localhost/wake",
    "http://localhost/health",
    "http://localhost/health",
  ]);
});

test("the supervisor bounds retries and ignores stale schedules", async () => {
  const values = new Map<string, unknown>();
  const ctx = {
    async blockConcurrencyWhile<T>(fn: () => Promise<T>) {
      return await fn();
    },
    storage: {
      values,
      async put(key: string, value: unknown) {
        values.set(key, value);
      },
      async get(key: string) {
        return values.get(key);
      },
    },
  };
  const worker = new Worker(
    ctx as never,
    {
      AWS_ACCESS_KEY_ID: "mock",
      AWS_ENDPOINT_URL_S3: "https://example.com",
      AWS_REGION: "us-east-1",
      AWS_SECRET_ACCESS_KEY: "mock",
      DATABASE_URL: "postgresql://user:pass@example.com/main",
    } as never,
  );
  const fake = worker as unknown as FakeContainer;
  fake.unavailable = true;
  await worker.wake();
  await worker.watch(fake.schedules[0]);
  await worker.watch(fake.schedules[1]);
  await worker.watch(fake.schedules[2]);
  expect(fake.schedules).toHaveLength(3);
  values.set("region-watch", "newer");
  await worker.watch(fake.schedules[0]);
  expect(fake.schedules).toHaveLength(3);
});

test("a legacy watch continues supervising busy work after its old deadline", async () => {
  const values = new Map<string, unknown>();
  const ctx = {
    storage: {
      async put(key: string, value: unknown) {
        values.set(key, value);
      },
      async get(key: string) {
        return values.get(key);
      },
    },
  };
  const worker = new Worker(
    ctx as never,
    {
      AWS_ACCESS_KEY_ID: "mock",
      AWS_ENDPOINT_URL_S3: "https://example.com",
      AWS_REGION: "us-east-1",
      AWS_SECRET_ACCESS_KEY: "mock",
      DATABASE_URL: "postgresql://user:pass@example.com/main",
    } as never,
  );
  const fake = worker as unknown as FakeContainer;
  await worker.wake();
  fake.health = { busy: true, outstanding: true, next_expiry: null };
  const legacy = { ...fake.schedules[0], deadline: Date.now() - 1 };
  await worker.watch(legacy);
  expect(fake.requests).toEqual(["http://localhost/health"]);
  expect(fake.schedules).toHaveLength(2);
  expect(fake.schedules[1]).not.toHaveProperty("deadline");
  expect(fake.stops).toBe(0);
});

test("a crash schedules a bounded lease-expiry check and stops the idle container", async () => {
  const values = new Map<string, unknown>();
  const ctx = {
    async blockConcurrencyWhile<T>(fn: () => Promise<T>) {
      return await fn();
    },
    storage: {
      async put(key: string, value: unknown) {
        values.set(key, value);
      },
      async get(key: string) {
        return values.get(key);
      },
    },
  };
  const worker = new Worker(
    ctx as never,
    {
      AWS_ACCESS_KEY_ID: "mock",
      AWS_ENDPOINT_URL_S3: "https://example.com",
      AWS_REGION: "us-east-1",
      AWS_SECRET_ACCESS_KEY: "mock",
      DATABASE_URL: "postgresql://user:pass@example.com/main",
    } as never,
  );
  const fake = worker as unknown as FakeContainer;
  await worker.wake();
  expect(fake.schedules[0].recoveryUntil).toBeGreaterThan(Date.now() + 140_000);
  delete fake.schedules[0].recoveryUntil;
  fake.health = { busy: false, outstanding: false, next_expiry: new Date(Date.now() + 90_000).toISOString() };
  await worker.watch(fake.schedules[0]);
  expect(fake.schedules).toHaveLength(2);
  expect(fake.schedules[1].recoveryUntil).toBeGreaterThan(Date.now() + 140_000);
  expect(fake.stops).toBe(1);
  fake.health.next_expiry = new Date(Date.now() + 300_000).toISOString();
  await worker.watch(fake.schedules[1]);
  expect(fake.schedules).toHaveLength(2);
  expect(fake.stops).toBe(2);
});

test("a stale health response cannot stop a newly awakened slot", async () => {
  const values = new Map<string, unknown>();
  const ctx = {
    async blockConcurrencyWhile<T>(fn: () => Promise<T>) {
      return await fn();
    },
    storage: {
      async put(key: string, value: unknown) {
        values.set(key, value);
      },
      async get(key: string) {
        return values.get(key);
      },
    },
  };
  const worker = new Worker(
    ctx as never,
    {
      AWS_ACCESS_KEY_ID: "mock",
      AWS_ENDPOINT_URL_S3: "https://example.com",
      AWS_REGION: "us-east-1",
      AWS_SECRET_ACCESS_KEY: "mock",
      DATABASE_URL: "postgresql://user:pass@example.com/main",
    } as never,
  );
  const fake = worker as unknown as FakeContainer;
  await worker.wake();
  fake.health = { busy: false, outstanding: false, next_expiry: null };
  fake.onHealth = async () => {
    fake.onHealth = undefined;
    await worker.wake();
  };
  await worker.watch(fake.schedules[0]);
  expect(fake.schedules).toHaveLength(2);
  expect(fake.stops).toBe(0);
});

test("a failed worker health response is consumed before retry", async () => {
  const values = new Map<string, unknown>();
  const ctx = {
    storage: {
      async put(key: string, value: unknown) {
        values.set(key, value);
      },
      async get(key: string) {
        return values.get(key);
      },
    },
  };
  const worker = new Worker(
    ctx as never,
    {
      AWS_ACCESS_KEY_ID: "mock",
      AWS_ENDPOINT_URL_S3: "https://example.com",
      AWS_REGION: "us-east-1",
      AWS_SECRET_ACCESS_KEY: "mock",
      DATABASE_URL: "postgresql://user:pass@example.com/main",
    } as never,
  );
  const fake = worker as unknown as FakeContainer;
  fake.healthStatus = 503;
  await worker.wake();
  await worker.watch(fake.schedules[0]);
  expect(fake.responses[0].bodyUsed).toBe(true);
  expect(fake.schedules).toHaveLength(2);
});

test("the pool wakes at most eight stable slots and tolerates partial failures", async () => {
  const woken: string[] = [];
  const failed = new Set<string>();
  runtime.WORKER = {
    idFromName: (name: string) => name,
    get: (name: string) => ({
      async wake() {
        woken.push(name);
        if (failed.has(name)) throw new Error("unavailable");
      },
    }),
  };
  await wakeWorker(0);
  await wakeWorker(-1);
  await wakeWorker(Number.NaN);
  expect(woken).toEqual([]);

  failed.add("region-0");
  await wakeWorker(1);
  expect(woken).toEqual(["region-0", "region-1"]);
  woken.length = 0;
  failed.clear();

  failed.add("region-1");
  await wakeWorker(2);
  expect(woken).toEqual(["region-0", "region-1", "region-2"]);
  woken.length = 0;

  await wakeWorker(99);
  expect(woken).toEqual([
    "region-0",
    "region-1",
    "region-2",
    "region-3",
    "region-4",
    "region-5",
    "region-6",
    "region-7",
  ]);
  woken.length = 0;
  for (const name of ["region-0", "region-1", "region-2", "region-3", "region-4", "region-5", "region-6", "region-7"])
    failed.add(name);
  await expect(wakeWorker(2)).rejects.toThrow("Could not wake any worker.");
  expect(woken).toEqual([
    "region-0",
    "region-1",
    "region-2",
    "region-3",
    "region-4",
    "region-5",
    "region-6",
    "region-7",
  ]);
});

test("index supervision coalesces cron calls and releases its container slot", async () => {
  const values = new Map<string, unknown>();
  const worker = new Worker(
    {
      blockConcurrencyWhile: async <T>(fn: () => Promise<T>) => fn(),
      storage: {
        get: async (key: string) => values.get(key),
        put: async (key: string, value: unknown) => {
          values.set(key, value);
        },
        delete: async (key: string) => {
          values.delete(key);
        },
      },
    } as never,
    {
      AWS_ENDPOINT_URL_S3: "http://localhost:9090",
      DATABASE_URL: "postgresql://test:test@localhost:5433/main",
    } as never,
  );
  const fake = worker as unknown as FakeContainer;
  await worker.index();
  await worker.index();
  expect(fake.requests.filter((url) => url.endsWith("/index"))).toHaveLength(1);
  const watch = fake.schedules[0] as unknown as { token: string; deadline: number };
  expect(values.get("index-watch")).toEqual(watch);
  await worker.watchIndex(watch);
  expect(fake.stops).toBe(0);
  fake.health.busy = false;
  await worker.watchIndex(watch);
  expect(fake.stops).toBe(1);
  expect(values.has("index-watch")).toBe(false);
  await worker.index();
  await worker.watchIndex(watch);
  expect(fake.stops).toBe(1);
});

test("capacity deferral backs off beyond three attempts and recovers without new slots", async () => {
  const values = new Map<string, unknown>();
  const worker = new Worker(
    {
      storage: {
        get: async (key: string) => values.get(key),
        put: async (key: string, value: unknown) => {
          values.set(key, value);
        },
      },
    } as never,
    { AWS_ENDPOINT_URL_S3: "https://example.com", DATABASE_URL: "postgresql://example.com/db" } as never,
  );
  const fake = worker as unknown as FakeContainer;
  fake.startError = new Error("Maximum number of running container instances exceeded.");
  await worker.wake();
  for (let i = 0; i < 4; i++) await worker.watch(fake.schedules[i]);
  expect(fake.delays).toEqual([1, 30, 60, 120, 240]);
  expect(fake.schedules[4].deferredUntil).toBe(fake.schedules[1].deferredUntil);
  fake.startError = undefined;
  await worker.watch(fake.schedules[4]);
  expect(fake.requests).toEqual(["http://localhost/health", "http://localhost/wake"]);
  expect(fake.schedules[5].failures).toBe(0);
  expect(fake.schedules[5].deferredUntil).toBeUndefined();
  fake.startError = new Error("Maximum number of running container instances exceeded.");
  await worker.watch({ ...fake.schedules[5], failures: 6, deferredUntil: Date.now() - 1 });
  expect(fake.schedules).toHaveLength(6);
});

test("index startup is coalesced, pre-arms recovery, and never blocks Durable Object events", async () => {
  const values = new Map<string, unknown>();
  const worker = new Worker(
    {
      blockConcurrencyWhile: () => {
        throw new Error("Slow lifecycle IO must not use a concurrency block");
      },
      storage: {
        get: async (key: string) => values.get(key),
        put: async (key: string, value: unknown) => {
          values.set(key, value);
        },
        delete: async (key: string) => {
          values.delete(key);
        },
      },
    } as never,
    { AWS_ENDPOINT_URL_S3: "https://example.com", DATABASE_URL: "postgresql://example.com/db" } as never,
  );
  const fake = worker as unknown as FakeContainer;
  fake.onStart = async () => {
    expect(values.has("index-watch")).toBe(true);
    expect(fake.schedules).toHaveLength(1);
  };
  await Promise.all([worker.index(), worker.index(), worker.index()]);
  expect(fake.requests).toEqual(["http://localhost/index"]);
  fake.healthStatus = 503;
  const watch = fake.schedules[0] as unknown as { token: string; deadline: number };
  await worker.watchIndex(watch);
  expect(fake.stops).toBe(0);
  fake.healthStatus = 200;
  fake.health.busy = false;
  await worker.watchIndex(watch);
  expect(fake.stops).toBe(1);
  expect(values.has("index-watch")).toBe(false);
  fake.startError = new Error("Maximum number of running container instances exceeded.");
  fake.onStart = undefined;
  await worker.index();
  expect(values.has("index-watch")).toBe(false);
  fake.startError = undefined;
  await worker.index();
  expect(fake.requests.filter((url) => url.endsWith("/index"))).toHaveLength(2);
  values.set("index-watch", "interrupted-legacy-claim");
  await worker.index();
  expect(values.get("index-watch")).toMatchObject({ deadline: expect.any(Number) });
  expect(fake.requests.filter((url) => url.endsWith("/index"))).toHaveLength(3);
});

test("a busy processor remains supervised during a queue health outage", async () => {
  const values = new Map<string, unknown>();
  const worker = new Worker(
    {
      storage: {
        get: async (key: string) => values.get(key),
        put: async (key: string, value: unknown) => {
          values.set(key, value);
        },
      },
    } as never,
    { AWS_ENDPOINT_URL_S3: "https://example.com", DATABASE_URL: "postgresql://example.com/db" } as never,
  );
  const fake = worker as unknown as FakeContainer;
  await worker.wake();
  fake.healthStatus = 503;
  fake.health.busy = true;
  for (let i = 0; i < 4; i++) await worker.watch(fake.schedules[i]);
  expect(fake.schedules).toHaveLength(5);
  expect(fake.stops).toBe(0);
});

test("failed wake scheduling retains the previous recovery watch", async () => {
  const values = new Map<string, unknown>();
  const worker = new Worker(
    {
      storage: {
        get: async (key: string) => values.get(key),
        put: async (key: string, value: unknown) => {
          values.set(key, value);
        },
        delete: async (key: string) => {
          values.delete(key);
        },
      },
    } as never,
    { AWS_ENDPOINT_URL_S3: "https://example.com", DATABASE_URL: "postgresql://example.com/db" } as never,
  );
  const fake = worker as unknown as FakeContainer;
  await worker.wake();
  const token = values.get("region-watch");
  fake.schedule = async () => {
    throw new Error("schedule unavailable");
  };
  await expect(worker.wake()).rejects.toThrow("schedule unavailable");
  expect(values.get("region-watch")).toBe(token);
  expect(fake.schedules).toHaveLength(1);
});

test("index startup failure after container start stops the container and clears the claim", async () => {
  const values = new Map<string, unknown>();
  const worker = new Worker(
    {
      storage: {
        get: async (key: string) => values.get(key),
        put: async (key: string, value: unknown) => {
          values.set(key, value);
        },
        delete: async (key: string) => {
          values.delete(key);
        },
      },
    } as never,
    { AWS_ENDPOINT_URL_S3: "https://example.com", DATABASE_URL: "postgresql://example.com/db" } as never,
  );
  const fake = worker as unknown as FakeContainer;
  fake.containerFetch = async (url: string) => {
    fake.requests.push(url);
    return Response.json({ error: "unavailable" }, { status: 503 });
  };
  await worker.index();
  expect(fake.requests).toEqual(["http://localhost/index"]);
  expect(fake.stops).toBe(1);
  expect(values.has("index-watch")).toBe(false);
});

test("refreshIndex checks a six-day window before starting the index container", async () => {
  const dialect = new PgDialect();
  const statements: string[] = [];
  let needed = false;
  const database = Layer.succeed(Database, {
    connect: Effect.succeed({
      execute: async (statement: SQL) => {
        statements.push(dialect.sqlToQuery(statement).sql);
        return [{ needed }];
      },
      $client: { end: async () => {} },
    }),
  });
  const calls: string[] = [];
  const previous = runtime.WORKER;
  runtime.WORKER = {
    idFromName: (name: string) => name,
    get: (name: string) => ({
      async index() {
        calls.push(name);
      },
    }),
  };
  try {
    await refreshIndex(database);
    expect(calls).toEqual([]);
    expect(statements).toHaveLength(1);
    expect(statements[0]).toContain("interval '6 days'");
    expect(statements[0]).not.toContain("interval '1 day'");

    needed = true;
    await refreshIndex(database);
    expect(calls).toEqual(["index"]);
  } finally {
    runtime.WORKER = previous;
  }
});
