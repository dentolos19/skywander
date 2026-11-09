import { mock } from "bun:test";

type Watch = { token: string; deadline: number; failures: number };
type FakeContext = {
  storage: {
    values: Map<string, unknown>;
    put(key: string, value: unknown): Promise<void>;
    get(key: string): Promise<unknown>;
  };
};

export class FakeContainer {
  ctx: FakeContext;
  env: Record<string, string>;
  schedules: Watch[] = [];
  health = { busy: false, outstanding: true };
  requests: string[] = [];
  unavailable = false;
  constructor(ctx: FakeContext, env: Record<string, string>) {
    this.ctx = ctx;
    this.env = env;
  }
  async schedule(_delay: number, _callback: string, watch: Watch) {
    this.schedules.push(watch);
  }
  async startAndWaitForPorts() {
    if (this.unavailable) throw new Error("unavailable");
  }
  async containerFetch(url: string) {
    this.requests.push(url);
    if (url.endsWith("/health")) return Response.json(this.health);
    this.health = { ...this.health, busy: true };
    return new Response(null, { status: 202 });
  }
}

mock.module("@cloudflare/containers", () => ({ Container: FakeContainer }));
