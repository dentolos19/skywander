import { createFileRoute } from "@tanstack/react-router";

import { getSkyGroups, getSkyObservations, resolveGroup } from "#/lib/sky/catalog.server";
import { SkyDataError, skyErrorResponse } from "#/lib/sky/manifest.server";
import { parseSelection } from "#/lib/sky/selection";

export const Route = createFileRoute("/api/sky/observations")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const params = new URL(request.url).searchParams;
          let selection;
          try {
            selection = parseSelection(Object.fromEntries(params));
          } catch {
            throw new SkyDataError("Invalid sky selection.", 400);
          }
          const group = resolveGroup(await getSkyGroups(), selection);
          return Response.json(await getSkyObservations(group, params.get("cursor") || undefined), {
            headers: { "Cache-Control": "no-cache" },
          });
        } catch (error) {
          return skyErrorResponse(error);
        }
      },
    },
  },
});
