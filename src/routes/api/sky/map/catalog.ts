import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import { getMapCatalog } from "#/lib/atlas/map.server";
import { runResponse } from "#/lib/atlas/runtime.server";

export const Route = createFileRoute("/api/sky/map/catalog")({
  server: {
    handlers: {
      GET: ({ request }) =>
        runResponse(
          getMapCatalog(
            new URL(request.url).searchParams.get("request") ?? undefined,
            new URL(request.url).searchParams.get("snapshot") ?? undefined,
          ).pipe(Effect.map((data) => Response.json(data, { headers: { "Cache-Control": "no-cache" } }))),
          request.signal,
        ),
    },
  },
});
