import { createFileRoute } from "@tanstack/react-router";

import emptyTile from "#/lib/sky/empty-tile.json";
import { readSkyObject, skyErrorResponse } from "#/lib/sky/manifest.server";
import { getMapResource } from "#/lib/sky/map.server";
export const Route = createFileRoute("/api/sky/hips/$comparisonId/$layer/$")({
  server: {
    handlers: {
      GET: async ({ params }) => {
        try {
          const key = await getMapResource(params.comparisonId, params.layer, params._splat || "");
          const response = key
            ? await readSkyObject(key)
            : new Response(
                Uint8Array.from(atob(emptyTile.png), (char) => char.charCodeAt(0)),
                { headers: { "Content-Type": "image/png" } },
              );
          const headers = new Headers({
            "Content-Type": response.headers.get("Content-Type") || "application/octet-stream",
            "X-Content-Type-Options": "nosniff",
          });
          headers.set("Cache-Control", "public, max-age=31536000, immutable");
          return new Response(response.body, { headers });
        } catch (error) {
          return skyErrorResponse(error);
        }
      },
    },
  },
});
