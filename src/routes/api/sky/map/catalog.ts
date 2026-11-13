import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import { getMapCatalog } from "#/lib/atlas/map.server";
import { runResponse } from "#/lib/atlas/runtime.server";

export const Route = createFileRoute("/api/sky/map/catalog")({
  server: {
    handlers: {
      GET: ({ request }) => {
        const url = new URL(request.url);
        return runResponse(
          getMapCatalog(
            url.searchParams.get("request") ?? undefined,
            url.searchParams.get("snapshot") ?? undefined,
          ).pipe(Effect.map((data) => Response.json(data, { headers: { "Cache-Control": "no-cache" } }))),
          request.signal,
        );
      },
    },
  },
});
