import { createFileRoute } from "@tanstack/react-router";

import { getSkyGroups } from "#/lib/sky/catalog.server";
import { skyErrorResponse } from "#/lib/sky/manifest.server";

export const Route = createFileRoute("/api/sky/groups")({
  server: {
    handlers: {
      GET: async () => {
        try {
          return Response.json(await getSkyGroups(), { headers: { "Cache-Control": "no-cache" } });
        } catch (error) {
          return skyErrorResponse(error);
        }
      },
    },
  },
});
