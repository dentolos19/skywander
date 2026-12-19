import { existsSync, readFileSync } from "node:fs";

import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Infisical from "@alchemy.run/infisical";
import * as Alchemy from "alchemy";
import * as Secrets from "alchemy/Secrets";
import { Stack } from "alchemy/Stack";
import { passphraseEncryption } from "alchemy/State/PassphraseEncryption";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { Worker } from "./src/lib/atlas/worker.ts";

const workerName = "tekong";
const productionStage = "production";
const infisicalProject = "tekong";
const domain = "tekong.dennise.me";
const gatewayCertificate = "./.tmp/gateway-local-ca.crt";

/**
 * Derives every resource name from `workerName`. Production keeps the names deployed before Alchemy, so adopting them
 * keeps the live Worker and its container, and every other stage appends its own name, so `tekong-worker` becomes
 * `tekong-worker-staging`. Names only allow lowercase letters, digits, and hyphens, so `dev_dennise` becomes
 * `dev-dennise`.
 */
const names = Effect.gen(function* () {
  const { stage } = yield* Stack;
  const suffix = stage === productionStage ? "" : `-${stage.toLowerCase().replace(/[^a-z0-9-]+/g, "-")}`;
  return (resource?: string) => `${workerName}${resource ? `-${resource}` : ""}${suffix}`;
});

export const Database = Effect.gen(function* () {
  const name = yield* names;
  return yield* Cloudflare.D1.Database("Database", { name: name(), migrations: "./migrations" });
});

export const Bucket = Effect.gen(function* () {
  const name = yield* names;
  return yield* Cloudflare.R2.Bucket("Bucket", { name: name() });
});

export const App = Cloudflare.Website.Vite(
  "App",
  Effect.gen(function* () {
    const { stage } = yield* Stack;
    const name = yield* names;
    const production = stage === productionStage;
    const development = process.env.ALCHEMY_DEV === "true";
    return {
      name: name(),
      main: "./src/server.ts",
      compatibility: { date: "2026-10-01", flags: ["nodejs_compat"] },
      // Production is served only on its custom domain; other stages use their workers.dev URL.
      domain: production ? domain : undefined,
      workersDev: !production,
      // Local development indexes on demand with `just index` instead of the weekly schedule.
      crons: development ? [] : ["0 0 * * mon"],
      dev: { port: 3000 },
      observability: {
        logs: { enabled: true, invocationLogs: true },
        traces: { enabled: true },
        issues: { enabled: true },
      },
      env: {
        // Forwards an extra trusted gateway certificate to the local container. Deployed stages never read it.
        ...(development && existsSync(gatewayCertificate)
          ? { ATLAS_DEV_CA_PEM: readFileSync(gatewayCertificate, "utf8") }
          : {}),
        DATABASE: yield* Database,
        BUCKET: yield* Bucket,
        // Region processing, products, indexing, and spectra share one image. Eight region slots leave capacity for
        // indexing and spectra. See decision 0101.
        WORKER: Cloudflare.Container<Worker>("Worker", {
          name: name("worker"),
          className: "Worker",
          context: import.meta.dirname,
          dockerfile: "./src-worker/Dockerfile",
          instanceType: "basic",
          maxInstances: 10,
        }),
      },
    };
  }),
);

export type AppEnv = Cloudflare.InferEnv<typeof App>;

export default Alchemy.Stack(
  "Tekong",
  {
    providers: Cloudflare.providers(),
    // The app's secrets come from Infisical: `prod` for production and `dev` for every other stage. Other stages
    // use a local `.env` instead when one exists, so someone without Infisical access can still run the app;
    // production never reads it. The shell comes first, so it only fills in what the source lacks, such as the
    // deployment credentials.
    secrets: ({ stage }) =>
      stage !== productionStage && existsSync(".env")
        ? [Secrets.ProcessEnv(), Secrets.DotEnv()]
        : [
            Secrets.ProcessEnv(),
            Infisical.Secrets({
              project: infisicalProject,
              environment: stage === productionStage ? "prod" : "dev",
            }),
          ],
    // `alchemy dev` keeps its state on this machine; deployed stages share one store in Cloudflare, a Durable
    // Object Worker named after the app, with secrets in state encrypted by `ALCHEMY_PASSWORD`.
    state:
      process.env.ALCHEMY_DEV === "true"
        ? Alchemy.localState()
        : Cloudflare.state({ workerName: `${workerName}-state` }).pipe(
            Layer.provide(Layer.orDie(passphraseEncryption({ passphrase: Config.Redacted("ALCHEMY_PASSWORD") }))),
          ),
  },
  Effect.gen(function* () {
    const app = yield* App;
    return { url: app.url };
  }).pipe(
    // Takes over resources deployed before Alchemy, keeping the live Worker and container, instead of failing on the
    // conflict.
    Alchemy.AdoptPolicy.adopt(true),
  ),
);
