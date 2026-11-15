import { expect, mock, test } from "bun:test";

import "./container";
import type { FakeContainer } from "./container";

const runtime: { WORKER?: unknown } = {};
mock.module("cloudflare:workers", () => ({ env: runtime }));
const { Worker, wakeWorker } = await import("../src/lib/atlas/worker");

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

test("the pool wakes at most five stable slots and tolerates partial failures", async () => {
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

  failed.add("atlas-regions");
  await wakeWorker(1);
  expect(woken).toEqual(["atlas-regions", "atlas-regions-1"]);
  woken.length = 0;
  failed.clear();

  failed.add("atlas-regions-1");
  await wakeWorker(2);
  expect(woken).toEqual(["atlas-regions", "atlas-regions-1", "atlas-regions-2"]);
  woken.length = 0;

  await wakeWorker(9);
  expect(woken).toEqual(["atlas-regions", "atlas-regions-1", "atlas-regions-2", "atlas-regions-3", "atlas-regions-4"]);
  woken.length = 0;
  for (const name of ["atlas-regions", "atlas-regions-1", "atlas-regions-2", "atlas-regions-3", "atlas-regions-4"])
    failed.add(name);
  await expect(wakeWorker(2)).rejects.toThrow("Could not wake any worker.");
  expect(woken).toEqual(["atlas-regions", "atlas-regions-1", "atlas-regions-2", "atlas-regions-3", "atlas-regions-4"]);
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
    {AWS_ENDPOINT_URL_S3:"http://localhost:9090",DATABASE_URL:"postgresql://test:test@localhost:5433/main"} as never,
  );
  const fake = worker as unknown as FakeContainer;
  await worker.index();
  await worker.index();
  expect(fake.requests.filter((url) => url.endsWith("/index"))).toHaveLength(1);
  const watch = fake.schedules[0] as unknown as { token: string; deadline: number };
  expect(values.get("index-watch")).toBe(watch.token);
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
