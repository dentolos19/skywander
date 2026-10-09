import { createFileRoute } from "@tanstack/react-router";

import { getSkyManifest } from "#/lib/sky/catalog.server";
import { SkyDataError, skyErrorResponse } from "#/lib/sky/manifest.server";
import { parseSelection } from "#/lib/sky/selection";

export const Route = createFileRoute("/api/sky/manifest")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          let selection;
          try {
            selection = parseSelection(Object.fromEntries(new URL(request.url).searchParams));
          } catch {
            throw new SkyDataError("Invalid sky selection.", 400);
          }
          return Response.json(await getSkyManifest(selection), { headers: { "Cache-Control": "no-cache" } });
        } catch (error) {
          return skyErrorResponse(error);
        }
      },
    },
  },
});
