import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import { getAtlasGroups } from "#/lib/atlas/catalog.server";
import { runResponse } from "#/lib/atlas/runtime.server";

export const Route = createFileRoute("/api/sky/groups")({
  server: {
    handlers: {
      GET: ({ request }) =>
        runResponse(
          getAtlasGroups().pipe(
            Effect.map((data) => Response.json(data, { headers: { "Cache-Control": "no-cache" } })),
          ),
          request.signal,
        ),
    },
  },
});
