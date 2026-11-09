import { expect, mock, test } from "bun:test";

import "./container";
import type { FakeContainer } from "./container";

mock.module("cloudflare:workers", () => ({ env: {} }));
const { Worker } = await import("../src/lib/atlas/worker");

test("the container supervisor drains outstanding work and stops after idle", async () => {
  const values = new Map<string, unknown>();
  const ctx = {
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
  await worker.watch(fake.schedules[1]);
  expect(fake.schedules).toHaveLength(3);
  expect(fake.requests).toEqual(["http://localhost/health", "http://localhost/wake", "http://localhost/health"]);
  fake.health = { busy: false, outstanding: false };
  await worker.watch(fake.schedules[2]);
  expect(fake.schedules).toHaveLength(3);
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
