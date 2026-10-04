import { createFileRoute } from "@tanstack/react-router";

import { getSkyManifest, skyErrorResponse } from "#/lib/sky/manifest.server";

export const Route = createFileRoute("/api/sky/manifest")({
  server: {
    handlers: {
      GET: async () => {
        try {
          return Response.json(await getSkyManifest(), { headers: { "Cache-Control": "no-cache" } });
        } catch (error) {
          return skyErrorResponse(error);
        }
      },
    },
  },
});
