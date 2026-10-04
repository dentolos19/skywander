import { createServerFn } from "@tanstack/react-start";

import { getSkyManifest, SkyDataError } from "./manifest.server";

export const loadSkyManifest = createServerFn({ method: "GET" }).handler(async () => {
  try {
    return { manifest: await getSkyManifest(), error: null };
  } catch (error) {
    return {
      manifest: null,
      error: error instanceof SkyDataError ? error.message : "Observations are temporarily unavailable.",
    };
  }
});
