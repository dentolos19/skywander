import { Container, type StopParams } from "@cloudflare/containers";
import { env, WorkerEntrypoint } from "cloudflare:workers";
import { sql } from "drizzle-orm";
import { Effect, Schema } from "effect";

import { Database, query } from "#/lib/database/database.server";
import { at } from "#/lib/database/sqlite";

import { containerFailure } from "./container-errors";
import { DATA_HOST, serveBindings } from "./data-bridge.server";
import { WORKER_LIMIT } from "./worker-pool";

type Watch = { token: string; failures: number; recoveryUntil?: number; deferredUntil?: number };
type IndexWatch = { token: string; deadline: number; failures?: number };
const Health = Schema.Struct({
  busy: Schema.Boolean,
  outstanding: Schema.Boolean,
  next_expiry: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

// A narrow environment keeps the Backend class out of the `Cloudflare.Env` type it is part of.
type BackendEnv = { DATABASE: D1Database; BUCKET: R2Bucket; ATLAS_DEV_CA_PEM?: string };

export class Backend extends Container<BackendEnv> {
  // Serialize lifecycle changes without Cloudflare's 30-second concurrency-block timeout.
  private lifecycle: Promise<unknown> = Promise.resolve();

  private exclusive<T>(run: () => Promise<T>): Promise<T> {
    const pending = this.lifecycle.then(run, run);
    this.lifecycle = pending.catch(() => {});
    return pending;
  }

  // The container reaches D1 and R2 through `DataBridge`. It is registered here instead of with `outboundByHost`, whose
  // handlers live in module state that the library's proxy entrypoint cannot see under `alchemy dev`.
  override async onStart() {
    const exports = this.ctx.exports as unknown as { DataBridge: (options: { props: object }) => Fetcher };
    await this.ctx.container?.interceptOutboundHttp(DATA_HOST, exports.DataBridge({ props: {} }));
  }

  defaultPort = 8080;
  sleepAfter = "2m";
  envVars = {
    SKYWANDER_DATA_URL: `http://${DATA_HOST}`,
    ...(import.meta.env.DEV ? { ATLAS_DEV_CA_PEM: this.env.ATLAS_DEV_CA_PEM ?? "" } : {}),
  };

  onError(error: unknown) {
    const failure = containerFailure(error);
    const details = {
      reason: failure.reason,
      resolution: "Check container capacity and health; saved queue and checkpoints are retained.",
    };
    if (failure.reason === "capacity" || failure.reason === "restarting")
      console.warn(
        "Container temporarily unavailable; retry after capacity recovers. Saved work is retained.",
        details,
      );
    else console.error("Container runtime failure.", details);
  }

  onStop({ exitCode, reason }: StopParams) {
    if (reason === "runtime_signal" && exitCode === 143)
      console.info("Container stopped during rollout; region leases and index checkpoints remain recoverable.");
    else if (exitCode !== 0 && exitCode !== 143)
      console.error(
        "Container exited unexpectedly. Check container logs, memory, and database connectivity; retry saved work after recovery.",
        { exitCode, reason },
      );
  }

  async wake() {
    return this.exclusive(async () => {
      const now = Date.now();
      const watch = {
        token: crypto.randomUUID(),
        failures: 0,
        recoveryUntil: now + 150_000,
      };
      const previous = await this.ctx.storage.get<string>("region-watch");
      await this.ctx.storage.put("region-watch", watch.token);
      try {
        await this.schedule(1, "watch", watch);
      } catch (error) {
        if (previous) await this.ctx.storage.put("region-watch", previous);
        else await this.ctx.storage.delete("region-watch");
        throw error;
      }
    });
  }

  async index(): Promise<void> {
    await this.exclusive(async () => {
      const previous = await this.ctx.storage.get<IndexWatch | string>("index-watch");
      if (previous && typeof previous !== "string" && previous.deadline > Date.now()) return;
      const watch = { token: crypto.randomUUID(), deadline: Date.now() + 900_000 };
      await this.ctx.storage.put("index-watch", watch);
      let started = false;
      try {
        // Arm recovery before startup so an interrupted RPC cannot strand the index claim.
        await this.schedule(15, "watchIndex", watch);
        await this.startAndWaitForPorts({
          ports: 8080,
          cancellationOptions: { instanceGetTimeoutMS: 120_000, portReadyTimeoutMS: 120_000 },
        });
        started = true;
        const response = await this.containerFetch("http://localhost/index", {
          method: "POST",
          signal: AbortSignal.timeout(10_000),
        });
        await response.text();
        if (!response.ok) throw new Error(`Index start returned HTTP ${response.status}.`);
      } catch (error) {
        if (started) {
          try {
            await this.stop();
          } catch {}
        }
        await this.ctx.storage.delete("index-watch");
        console.warn("Observation indexing deferred; the next cron will retry from its retained checkpoint.", {
          reason: containerFailure(error).reason,
        });
      }
    });
  }

  async watchIndex(watch: IndexWatch): Promise<void> {
    await this.exclusive(async () => {
      const current = await this.ctx.storage.get<IndexWatch | string>("index-watch");
      if ((typeof current === "string" ? current : current?.token) !== watch.token) return;
      try {
        const response = await this.containerFetch("http://localhost/health", { signal: AbortSignal.timeout(10_000) });
        const body = Schema.decodeUnknownSync(Health)(await response.json());
        if (!response.ok && !body.busy) throw new Error(`Index health returned HTTP ${response.status}.`);
        if (body.busy && Date.now() < watch.deadline) {
          await this.schedule(15, "watchIndex", { ...watch, failures: 0 });
          return;
        }
      } catch (error) {
        if ((watch.failures ?? 0) < 2 && Date.now() < watch.deadline) {
          await this.schedule(30, "watchIndex", { ...watch, failures: (watch.failures ?? 0) + 1 });
          return;
        }
        console.warn(
          "Observation index health could not be confirmed; its checkpoint is retained and the next cron will retry.",
          {
            reason: containerFailure(error).reason,
          },
        );
      }
      try {
        await this.stop();
        await this.ctx.storage.delete("index-watch");
      } catch {
        console.error(
          "Could not release the index container. Check container health and capacity; the claim expires within 15 minutes.",
        );
      }
    });
  }

  /** Runs one spectrum read inside the container (its web server answers /spectrum). */
  async spectrum(query: string): Promise<{ status: number; body: string }> {
    const signal = AbortSignal.timeout(270_000);
    await this.exclusive(() =>
      this.startAndWaitForPorts({
        ports: 8080,
        cancellationOptions: { abort: signal, instanceGetTimeoutMS: 120_000, portReadyTimeoutMS: 120_000 },
      }),
    );
    const response = await this.containerFetch(`http://localhost/spectrum?${query}`, { signal });
    return { status: response.status, body: await response.text() };
  }

  async watch(watch: Watch): Promise<void> {
    if ((await this.ctx.storage.get("region-watch")) !== watch.token) return;
    if (watch.deferredUntil !== undefined && Date.now() >= watch.deferredUntil) {
      console.error(
        "Container recovery window expired; queued work is retained. Wait for capacity to recover, then retry the saved request from Regions.",
      );
      return;
    }
    try {
      const started = await this.exclusive(async () => {
        if ((await this.ctx.storage.get("region-watch")) !== watch.token) return false;
        await this.startAndWaitForPorts({
          ports: 8080,
          cancellationOptions: { instanceGetTimeoutMS: 120_000, portReadyTimeoutMS: 120_000 },
        });
        return true;
      });
      if (!started) return;
      const response = await this.containerFetch("http://localhost/health", { signal: AbortSignal.timeout(10_000) });
      const body = await response.text();
      const health = Schema.decodeUnknownSync(Health)(JSON.parse(body));
      if (!response.ok && !health.busy) throw new Error(`Backend health returned HTTP ${response.status}.`);
      if ((await this.ctx.storage.get("region-watch")) !== watch.token) return;
      if (!health.busy && !health.outstanding) {
        const expiry =
          "next_expiry" in health && typeof health.next_expiry === "string"
            ? Date.parse(health.next_expiry)
            : undefined;
        if (expiry !== undefined && !Number.isFinite(expiry)) throw new Error("Invalid lease expiry.");
        await this.exclusive(async () => {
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
        const started = await this.containerFetch("http://localhost/wake", {
          method: "POST",
          signal: AbortSignal.timeout(10_000),
        });
        await started.text();
        if (!started.ok) throw new Error("Could not wake worker.");
      }
      if ((await this.ctx.storage.get("region-watch")) === watch.token)
        await this.schedule(30, "watch", { token: watch.token, failures: 0, recoveryUntil: Date.now() + 150_000 });
    } catch (error) {
      if ((await this.ctx.storage.get("region-watch")) !== watch.token) return;
      const failure = containerFailure(error);
      const deferredUntil = watch.deferredUntil ?? Date.now() + 900_000;
      if ((failure.reason === "capacity" || failure.reason === "restarting") && Date.now() < deferredUntil) {
        const delay = Math.min(
          300,
          Math.max(1, Math.ceil((deferredUntil - Date.now()) / 1000)),
          30 * 2 ** Math.min(watch.failures, 4),
        );
        await this.schedule(delay, "watch", { ...watch, failures: watch.failures + 1, deferredUntil });
        console.warn("Processing deferred; queued work is retained and this slot will retry automatically.", {
          reason: failure.reason,
          retry_after_seconds: delay,
        });
        return;
      }
      if (watch.failures < 2 && (await this.ctx.storage.get("region-watch")) === watch.token)
        await this.schedule(30, "watch", {
          ...watch,
          failures: watch.failures + 1,
        });
      else
        console.error(
          "Processing recovery stopped; queued work is retained. Retry from Regions after capacity recovers. If repeated, check container limits, health, and database connectivity.",
          { reason: failure.reason },
        );
    }
  }
}

export async function wakeWorker(count: number): Promise<void> {
  const size = Number.isNaN(count) ? 0 : Math.min(WORKER_LIMIT, Math.max(0, Math.trunc(count)));
  if (!size) return;
  const workers = env.BACKEND as DurableObjectNamespace<Backend>;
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
          return workers.get(workers.idFromName(`region-${index}`)).wake();
        }),
      ),
    );
    started += results.filter((result) => result.status === "fulfilled").length;
  }
  if (!started) throw new Error("Could not wake any worker.");
}

/** Spectra have their own container instance, separate from the region pool. */
export function spectrumWorker() {
  const workers = env.BACKEND as DurableObjectNamespace<Backend>;
  return workers.get(workers.idFromName("spectrum"));
}

export async function refreshIndex(database = Database.layer): Promise<void> {
  const [state] = await Effect.runPromise(
    query(
      sql`SELECT
    (SELECT count(*) FROM spherex_releases WHERE listed_at>${at("-6 days")})<2
    OR EXISTS(SELECT 1 FROM spherex_partitions WHERE published_scan IS NULL OR scanning IS NOT NULL
      OR updated_at<${at("-6 days")}) AS needed`,
      Schema.Struct({ needed: Schema.BooleanFromBit }),
    ).pipe(Effect.provide(database)),
  );
  if (!state?.needed) return;
  const workers = env.BACKEND as DurableObjectNamespace<Backend>;
  await workers.get(workers.idFromName("index")).index();
}

/** Serves the container's data requests with this Worker's D1 and R2 bindings (decision 0112). */
export class DataBridge extends WorkerEntrypoint<BackendEnv> {
  override fetch(request: Request) {
    return serveBindings(request, new URL(request.url).pathname.slice(1), this.env);
  }
}
