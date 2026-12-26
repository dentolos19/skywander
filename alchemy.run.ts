import { existsSync, readFileSync } from "node:fs";

import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import { makeRandom } from "alchemy/Random";
import * as Secrets from "alchemy/Secrets";
import { Stack } from "alchemy/Stack";
import { passphraseEncryption } from "alchemy/State/PassphraseEncryption";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { Backend, Observatory } from "./src/lib/atlas/backend.server.ts";

const workerName = "skywander";
const productionStage = "production";
const domain = "skywander.dennise.me";
// Redirects links to the former name, Space Tekong. Remove it to retire the old domain. See decision 0120.
const formerDomain = "tekong.dennise.me";
const gatewayCertificate = "./.tmp/gateway-local-ca.crt";

/**
 * Derives every resource name from `workerName`: the app Worker, database, and bucket are `skywander`, and the
 * container `skywander-observatory`. Every other stage appends its own name, so `skywander` becomes `skywander-staging`.
 * Names only allow lowercase letters, digits, and hyphens, so `dev_dennise` becomes `dev-dennise`.
 */
const names = Effect.gen(function* () {
  const { stage } = yield* Stack;
  const suffix = stage === productionStage ? "" : `-${stage.toLowerCase().replace(/[^a-z0-9-]+/g, "-")}`;
  return (resource?: string) => `${workerName}${resource ? `-${resource}` : ""}${suffix}`;
});

// Without a hint, Cloudflare stores data near the machine that deploys first, which is a GitHub runner in the US.
const dataLocation = "apac";

/**
 * Production holds the catalog, the retained imagery, and the Worker's Durable Objects, so Alchemy refuses any plan that
 * would replace or delete them. Other stages stay destroyable. To remove one on purpose, deploy once without the policy
 * first. The policy is not a prop, so it never shows in a plan. See decision 0118.
 */
const protectProduction = Alchemy.RemovalPolicy.protect(Effect.map(Stack, ({ stage }) => stage === productionStage));

export const Database = Effect.gen(function* () {
  const name = yield* names;
  return yield* Cloudflare.D1.Database("Database", {
    name: name(),
    migrations: "./migrations",
    primaryLocationHint: dataLocation,
  });
}).pipe(protectProduction);

export const Bucket = Effect.gen(function* () {
  const name = yield* names;
  return yield* Cloudflare.R2.Bucket("Bucket", { name: name(), locationHint: dataLocation });
}).pipe(protectProduction);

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
      domain: production ? { name: domain, redirects: [formerDomain] } : undefined,
      workersDev: !production,
      // Local development has no schedule; trigger the index by hand. See the development guide.
      crons: development ? [] : ["0 0 * * mon"],
      dev: { port: 3000 },
      observability: {
        enabled: true,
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
        OBSERVATORY: Cloudflare.Container<Observatory>("Observatory", {
          name: name("observatory"),
          className: "Observatory",
          context: import.meta.dirname,
          dockerfile: "./src/backend/Dockerfile",
          instanceType: "basic",
          maxInstances: 10,
          // Replace a quarter of the instances at a time so an image change never restarts every running job at once.
          // A change here alone does not start a rollout. See decision 0118.
          rollout: { strategy: "rolling", stepPercentage: 25 },
          // Ships the Python backend's stdout and stderr to Workers Logs.
          observability: { logs: { enabled: true } },
        }),
        // The former container, removed by the next deployment. See decision 0126.
        BACKEND: Cloudflare.Container<Backend>("Backend", {
          name: name("backend"),
          className: "Backend",
          context: import.meta.dirname,
          dockerfile: "./src/backend/Dockerfile",
          instanceType: "basic",
          maxInstances: 10,
          rollout: { strategy: "rolling", stepPercentage: 25 },
          observability: { logs: { enabled: true } },
        }),
        // Throttles each visitor's outside work: spectra, which wake a container, name lookups, region estimates,
        // and catalog overlays. See decisions 0118, 0122, and 0123.
        REQUEST_LIMIT: Cloudflare.RateLimit("REQUEST_LIMIT", { namespaceId: 1601, simple: { limit: 20, period: 60 } }),
        // Hashes visitor addresses. Alchemy generates it once per stage and keeps it in state. See decision 0124.
        ADDRESS_KEY: yield* makeRandom("AddressKey"),
      },
    };
  }),
);

export type AppEnv = Cloudflare.InferEnv<typeof App>;

export default Alchemy.Stack(
  "Skywander",
  {
    providers: Cloudflare.providers(),
    // No secret comes from outside: D1 and R2 are bindings, the container reaches them through the Worker, and Alchemy
    // generates `ADDRESS_KEY`. The stack reads only the process environment, which holds the Cloudflare credentials
    // and `ALCHEMY_PASSWORD`. See decision 0117.
    secrets: Secrets.ProcessEnv(),
    // `alchemy dev` keeps its state on this machine; deployed stages use the store that every project
    // shares, which the Denizen repository provisions, with secrets in state encrypted by `ALCHEMY_PASSWORD`.
    state:
      process.env.ALCHEMY_DEV === "true"
        ? Alchemy.localState()
        : Cloudflare.state({ workerName: "denizen-state", domain: "state.dennise.me" }).pipe(
            Layer.provide(Layer.orDie(passphraseEncryption({ passphrase: Config.Redacted("ALCHEMY_PASSWORD") }))),
          ),
  },
  Effect.gen(function* () {
    const app = yield* App;
    return { url: app.url };
  }),
);
