import { createFileRoute } from "@tanstack/react-router";

import { skyErrorResponse } from "#/lib/sky/manifest.server";
import { getMapCatalog } from "#/lib/sky/map.server";
export const Route = createFileRoute("/api/sky/map/catalog")({
  server: {
    handlers: {
      GET: async () => {
        try {
          return Response.json(await getMapCatalog(), { headers: { "Cache-Control": "no-cache" } });
        } catch (error) {
          return skyErrorResponse(error);
        }
      },
    },
  },
});
