import { existsSync, readFileSync } from "node:fs";

import { bindings, defineConfig, defineContainer, exports, triggers } from "cf/config";

import * as entrypoint from "./src/server.ts" with { type: "cf-worker" };

export default defineConfig(({ mode, isPreview }) => {
  if (mode === "preview" && !isPreview) {
    throw new Error("Use cf previews deploy for preview builds.");
  }
  const workerName = "tekong";
  const secret = (name: string) => {
    if (!isPreview) return bindings.secret();
    const text = process.env[name];
    if (!text) throw new Error(`Missing preview secret: ${name}`);
    // shortcut: cf previews deploy lacks --secrets-file; use encrypted upload metadata until supported.
    return { type: "unsafe:secret_text" as const, text };
  };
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
      domains: isPreview
        ? []
        : [
            { hostname: "tekong.dennise.me", production: true, previews: false },
            { hostname: `${workerName}.dennise.dev`, production: false, previews: true },
          ],
      workersDev: false,
      previewUrls: false,
      triggers: isPreview || mode === "development" ? [] : [triggers.scheduled({ schedule: "* * * * *" })],
      exports: {
        Worker: exports.durableObject({ storage: "sqlite", container: worker }),
      },
      env: {
        ATLAS_DEV_CA_PEM:
          !isPreview && mode === "development" && existsSync(new URL("./.tmp/gateway-local-ca.crt", import.meta.url))
            ? bindings.text(readFileSync(new URL("./.tmp/gateway-local-ca.crt", import.meta.url), "utf8"))
            : undefined,
        AWS_ACCESS_KEY_ID: secret("AWS_ACCESS_KEY_ID"),
        AWS_ENDPOINT_URL_S3: secret("AWS_ENDPOINT_URL_S3"),
        AWS_REGION: secret("AWS_REGION"),
        AWS_SECRET_ACCESS_KEY: secret("AWS_SECRET_ACCESS_KEY"),
        DATABASE_URL: secret("DATABASE_URL"),
        // A local class binding gives each Preview its own Container namespace.
        WORKER: isPreview
          ? { type: "unsafe:durable_object_namespace", class_name: "Worker" }
          : bindings.durableObject({ worker: workerName, exportName: "Worker" }),
      },
    },
    containers: [worker],
  };
});
