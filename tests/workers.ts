import { mock } from "bun:test";

// Bun has no Workers runtime, so `bunfig.toml` loads this stand-in before every test file. Tests add the bindings they need.
mock.module("cloudflare:workers", () => ({
  env: { ADDRESS_KEY: "test-address-key" },
  WorkerEntrypoint: class {},
  waitUntil: mock(),
}));
