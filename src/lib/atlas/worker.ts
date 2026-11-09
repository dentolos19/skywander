import { Container } from "@cloudflare/containers";
import { env } from "cloudflare:workers";

type Watch = { token: string; deadline: number; failures: number };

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
    const watch = { token: crypto.randomUUID(), deadline: Date.now() + 2 * 60 * 60_000, failures: 0 };
    await this.ctx.storage.put("region-watch", watch.token);
    await this.schedule(1, "watch", watch);
  }

  async watch(watch: Watch): Promise<void> {
    if ((await this.ctx.storage.get("region-watch")) !== watch.token || Date.now() >= watch.deadline) return;
    try {
      await this.startAndWaitForPorts({
        ports: 8080,
        cancellationOptions: { instanceGetTimeoutMS: 120_000, portReadyTimeoutMS: 120_000 },
      });
      const response = await this.containerFetch("http://localhost/health");
      if (!response.ok) throw new Error("Could not check worker.");
      const health: unknown = await response.json();
      if (
        typeof health !== "object" ||
        health === null ||
        !("busy" in health) ||
        typeof health.busy !== "boolean" ||
        !("outstanding" in health) ||
        typeof health.outstanding !== "boolean"
      )
        throw new Error("Invalid worker status.");
      if (!health.busy && !health.outstanding) return;
      if (!health.busy) {
        const started = await this.containerFetch("http://localhost/wake", { method: "POST" });
        if (!started.ok) throw new Error("Could not wake worker.");
      }
      if ((await this.ctx.storage.get("region-watch")) === watch.token)
        await this.schedule(30, "watch", { ...watch, failures: 0 });
    } catch {
      if (watch.failures < 2 && (await this.ctx.storage.get("region-watch")) === watch.token)
        await this.schedule(30, "watch", { ...watch, failures: watch.failures + 1 });
      else console.error("Worker could not be started. A request retry is required.");
    }
  }
}

export async function wakeWorker(): Promise<void> {
  const workers = env.WORKER as DurableObjectNamespace<Worker>;
  await workers.get(workers.idFromName("atlas-regions")).wake();
}
