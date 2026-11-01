import { bindings, defineConfig } from "cf/config";

import * as entrypoint from "./src/server.ts" with { type: "cf-worker" };

export default defineConfig({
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
    env: {
      AWS_ACCESS_KEY_ID: bindings.secret(),
      AWS_ENDPOINT_URL_S3: bindings.secret(),
      AWS_REGION: bindings.secret(),
      AWS_SECRET_ACCESS_KEY: bindings.secret(),
      DATABASE_URL: bindings.secret(),
    },
  },
});
