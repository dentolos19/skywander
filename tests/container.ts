import { mock } from "bun:test";

type Watch = { token: string; failures: number; recoveryUntil?: number; deferredUntil?: number };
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
  delays: number[] = [];
  health: { busy: boolean; outstanding: boolean; next_expiry: string | null } = {
    busy: false,
    outstanding: true,
    next_expiry: null,
  };
  requests: string[] = [];
  responses: Response[] = [];
  stops = 0;
  healthStatus = 200;
  onHealth?: () => Promise<void>;
  unavailable = false;
  startError?: Error;
  onStart?: () => Promise<void>;
  constructor(ctx: FakeContext, env: Record<string, string>) {
    this.ctx = ctx;
    this.env = env;
  }
  async schedule(_delay: number, _callback: string, watch: Watch) {
    this.delays.push(_delay);
    this.schedules.push(watch);
  }
  async startAndWaitForPorts() {
    await this.onStart?.();
    if (this.startError) throw this.startError;
    if (this.unavailable) throw new Error("unavailable");
  }
  async stop() {
    this.stops++;
  }
  async containerFetch(url: string) {
    this.requests.push(url);
    const response = url.endsWith("/health")
      ? Response.json(this.health, { status: this.healthStatus })
      : Response.json({ accepted: true }, { status: 202 });
    if (url.endsWith("/health")) await this.onHealth?.();
    else this.health = { ...this.health, busy: true };
    this.responses.push(response);
    return response;
  }
}

mock.module("@cloudflare/containers", () => ({ Container: FakeContainer }));
