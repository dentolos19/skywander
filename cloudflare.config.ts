import { existsSync, readFileSync } from "node:fs";

import { bindings, defineConfig, defineContainer, exports, triggers } from "cf/config";

import * as entrypoint from "./src/server.ts" with { type: "cf-worker" };

export default defineConfig(({ mode, isPreview }) => {
  if (isPreview || mode === "preview") throw new Error("Preview deployments are disabled.");
  const workerName = "tekong";
  const worker = defineContainer({
    name: `${workerName}-worker`,
    image: { dockerfile: "./src-worker/Dockerfile", buildContext: "." },
    instanceType: "basic",
    // shortcut: Keep in sync with WORKER_LIMIT until cf dev can share the runtime module.
    maxInstances: 5,
  });
  return {
    worker: {
      name: workerName,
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
      domains: [{ hostname: "tekong.dennise.me", production: true, previews: false }],
      workersDev: false,
      previewUrls: false,
      triggers: mode === "development" ? [] : [triggers.scheduled({ schedule: "* * * * *" })],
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
        WORKER: bindings.durableObject({ worker: workerName, exportName: "Worker" }),
      },
    },
    containers: [worker],
  };
});
