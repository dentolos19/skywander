import { createFileRoute } from "@tanstack/react-router";

import { skyErrorResponse } from "#/lib/sky/manifest.server";
import { getMapComparison } from "#/lib/sky/map.server";
export const Route = createFileRoute("/api/sky/map/$comparisonId")({
  server: {
    handlers: {
      GET: async ({ params }) => {
        try {
          return Response.json(await getMapComparison(params.comparisonId), {
            headers: { "Cache-Control": "public, max-age=31536000, immutable" },
          });
        } catch (error) {
          return skyErrorResponse(error);
        }
      },
    },
  },
});
