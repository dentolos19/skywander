import { existsSync, readFileSync } from "node:fs";

import { bindings, defineConfig, defineContainer, exports } from "cf/config";

import * as entrypoint from "./src/server.ts" with { type: "cf-worker" };

const worker = defineContainer({
  name: "tekong-worker",
  image: { dockerfile: "./src-worker/Dockerfile", buildContext: "." },
  instanceType: "basic",
  // shortcut: Keep in sync with WORKER_LIMIT until cf dev can share the runtime module.
  maxInstances: 5,
});

export default defineConfig(({ mode }) => ({
  worker: {
    name: "tekong",
    compatibilityDate: "2026-10-01",
    compatibilityFlags: ["nodejs_compat"],
    entrypoint,
    observability: {
      logs: {
        enabled: true,
      },
      traces: {
        enabled: true,
      },
      issues: {
        enabled: true,
      },
    },
    domains: ["tekong.dennise.me"],
    exports: {
      Worker: exports.durableObject({ storage: "sqlite", container: worker }),
    },
    env: {
      ATLAS_DEV_CA_PEM:
        mode === "development" && existsSync(new URL("./.tmp/gateway-local-ca.crt", import.meta.url))
          ? bindings.text(readFileSync(new URL("./.tmp/gateway-local-ca.crt", import.meta.url), "utf8"))
          : undefined,
      AWS_ACCESS_KEY_ID: bindings.secret(),
      AWS_ENDPOINT_URL_S3: bindings.secret(),
      AWS_REGION: bindings.secret(),
      AWS_SECRET_ACCESS_KEY: bindings.secret(),
      DATABASE_URL: bindings.secret(),
      WORKER: bindings.durableObject({ worker: "tekong", exportName: "Worker" }),
    },
  },
  containers: [worker],
}));
