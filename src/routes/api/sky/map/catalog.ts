import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import { getMapCatalog } from "#/lib/sky/map.server";
import { runResponse } from "#/lib/sky/runtime.server";

export const Route = createFileRoute("/api/sky/map/catalog")({
  server: {
    handlers: {
      GET: ({ request }) =>
        runResponse(
          getMapCatalog().pipe(Effect.map((data) => Response.json(data, { headers: { "Cache-Control": "no-cache" } }))),
          request.signal,
        ),
    },
  },
});
