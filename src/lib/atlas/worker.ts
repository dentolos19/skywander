import { Container } from "@cloudflare/containers";
import { env } from "cloudflare:workers";
import { sql } from "drizzle-orm";
import { Effect, Schema } from "effect";

import { Database, query } from "#/lib/database/database.server";

import { WORKER_LIMIT } from "./worker-pool";

type Watch = { token: string; failures: number; recoveryUntil?: number };

function containerUrl(value: string): string {
  const url = new URL(value);
  if (["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
    url.hostname = "host.docker.internal";
    return url.toString();
  }
  return value;
}

export class Worker extends Container<Cloudflare.Env> {
  defaultPort = 8080;
  sleepAfter = "2m";
  envVars = {
    AWS_ACCESS_KEY_ID: this.env.AWS_ACCESS_KEY_ID,
    AWS_ENDPOINT_URL_S3: containerUrl(this.env.AWS_ENDPOINT_URL_S3),
    AWS_REGION: this.env.AWS_REGION,
    AWS_SECRET_ACCESS_KEY: this.env.AWS_SECRET_ACCESS_KEY,
    DATABASE_URL: containerUrl(this.env.DATABASE_URL),
    ...(import.meta.env.DEV
      ? { ATLAS_DEV_CA_PEM: (this.env as Cloudflare.Env & { ATLAS_DEV_CA_PEM?: string }).ATLAS_DEV_CA_PEM ?? "" }
      : {}),
  };

  async wake() {
    const now = Date.now();
    const watch = {
      token: crypto.randomUUID(),
      failures: 0,
      recoveryUntil: now + 150_000,
    };
    await this.ctx.storage.put("region-watch", watch.token);
    await this.schedule(1, "watch", watch);
  }

  async index(): Promise<void> {
    await this.ctx.blockConcurrencyWhile(async () => {
      if (await this.ctx.storage.get("index-watch")) return;
      await this.startAndWaitForPorts({
        ports: 8080,
        cancellationOptions: { instanceGetTimeoutMS: 120_000, portReadyTimeoutMS: 120_000 },
      });
      const response = await this.containerFetch("http://localhost/index", { method: "POST" });
      await response.text();
      if (!response.ok) throw new Error("Could not start observation indexing.");
      const watch = { token: crypto.randomUUID(), deadline: Date.now() + 660_000 };
      await this.ctx.storage.put("index-watch", watch.token);
      await this.schedule(15, "watchIndex", watch);
    });
  }

  async watchIndex(watch: { token: string; deadline: number }): Promise<void> {
    if ((await this.ctx.storage.get("index-watch")) !== watch.token) return;
    try {
      const response = await this.containerFetch("http://localhost/health");
      const body = (await response.json()) as { busy?: boolean };
      if (response.ok && body.busy === true && Date.now() < watch.deadline) {
        await this.schedule(15, "watchIndex", watch);
        return;
      }
    } catch {
      console.error("Observation indexer stopped; its checkpoint is retained.");
    }
    await this.ctx.blockConcurrencyWhile(async () => {
      if ((await this.ctx.storage.get("index-watch")) !== watch.token) return;
      try {
        await this.stop();
      } finally {
        await this.ctx.storage.delete("index-watch");
      }
    });
  }

  /** Runs one spectrum read inside the container (its web server answers /spectrum). */
  async spectrum(query: string): Promise<{ status: number; body: string }> {
    await this.startAndWaitForPorts({
      ports: 8080,
      cancellationOptions: { instanceGetTimeoutMS: 120_000, portReadyTimeoutMS: 120_000 },
    });
    const response = await this.containerFetch(`http://localhost/spectrum?${query}`);
    return { status: response.status, body: await response.text() };
  }

  async watch(watch: Watch): Promise<void> {
    if ((await this.ctx.storage.get("region-watch")) !== watch.token) return;
    try {
      await this.startAndWaitForPorts({
        ports: 8080,
        cancellationOptions: { instanceGetTimeoutMS: 120_000, portReadyTimeoutMS: 120_000 },
      });
      const response = await this.containerFetch("http://localhost/health");
      const body = await response.text();
      if (!response.ok) throw new Error("Could not check worker.");
      const health: unknown = JSON.parse(body);
      if (
        typeof health !== "object" ||
        health === null ||
        !("busy" in health) ||
        typeof health.busy !== "boolean" ||
        !("outstanding" in health) ||
        typeof health.outstanding !== "boolean" ||
        ("next_expiry" in health && health.next_expiry !== null && typeof health.next_expiry !== "string")
      )
        throw new Error("Invalid worker status.");
      if (!health.busy && !health.outstanding) {
        const expiry =
          "next_expiry" in health && typeof health.next_expiry === "string"
            ? Date.parse(health.next_expiry)
            : undefined;
        if (expiry !== undefined && !Number.isFinite(expiry)) throw new Error("Invalid lease expiry.");
        await this.ctx.blockConcurrencyWhile(async () => {
          if ((await this.ctx.storage.get("region-watch")) !== watch.token) return;
          const now = Date.now();
          const recoveryUntil = watch.recoveryUntil ?? now + 150_000;
          const recoveryAt = expiry ?? (!("next_expiry" in health) ? recoveryUntil : undefined);
          if (recoveryAt !== undefined && now < recoveryUntil && recoveryAt <= recoveryUntil) {
            await this.schedule(Math.max(5, Math.ceil((recoveryAt + 1000 - now) / 1000)), "watch", {
              token: watch.token,
              failures: 0,
              recoveryUntil,
            });
          }
          await this.stop();
        });
        return;
      }
      if (!health.busy) {
        const started = await this.containerFetch("http://localhost/wake", { method: "POST" });
        await started.text();
        if (!started.ok) throw new Error("Could not wake worker.");
      }
      if ((await this.ctx.storage.get("region-watch")) === watch.token)
        await this.schedule(30, "watch", { token: watch.token, failures: 0, recoveryUntil: Date.now() + 150_000 });
    } catch {
      if (watch.failures < 2 && (await this.ctx.storage.get("region-watch")) === watch.token)
        await this.schedule(30, "watch", {
          token: watch.token,
          failures: watch.failures + 1,
          recoveryUntil: watch.recoveryUntil,
        });
      else console.error("Worker could not be started. A request retry is required.");
    }
  }
}

export async function wakeWorker(count: number): Promise<void> {
  const size = Number.isNaN(count) ? 0 : Math.min(WORKER_LIMIT, Math.max(0, Math.trunc(count)));
  if (!size) return;
  const workers = env.WORKER as DurableObjectNamespace<Worker>;
  let next = 0;
  let started = 0;
  while (started < size && next < WORKER_LIMIT) {
    const first = next;
    const batch = Math.min(size - started, WORKER_LIMIT - next);
    next += batch;
    const results = await Promise.allSettled(
      Array.from({ length: batch }, (_, offset) =>
        Promise.resolve().then(() => {
          const index = first + offset;
          return workers.get(workers.idFromName(index ? `atlas-regions-${index}` : "atlas-regions")).wake();
        }),
      ),
    );
    started += results.filter((result) => result.status === "fulfilled").length;
  }
  if (!started) throw new Error("Could not wake any worker.");
}

/** Spectra have their own container instance, separate from the region pool. */
export function spectrumWorker() {
  const workers = env.WORKER as DurableObjectNamespace<Worker>;
  return workers.get(workers.idFromName("atlas-spectrum"));
}

export async function refreshIndex(): Promise<void> {
  const [state] = await Effect.runPromise(
    query(
      sql`SELECT
    (SELECT count(*) FROM spherex_releases WHERE listed_at>now()-interval '1 day')<2
    OR EXISTS(SELECT 1 FROM spherex_partitions WHERE published_scan IS NULL OR scanning IS NOT NULL
      OR updated_at<now()-interval '1 day') AS needed`,
      Schema.Struct({ needed: Schema.Boolean }),
    ).pipe(Effect.provide(Database.layer)),
  );
  if (!state?.needed) return;
  const workers = env.WORKER as DurableObjectNamespace<Worker>;
  await workers.get(workers.idFromName("atlas-index")).index();
}
