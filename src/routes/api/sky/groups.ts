import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import { getSkyGroups } from "#/lib/sky/catalog.server";
import { runResponse } from "#/lib/sky/runtime.server";

export const Route = createFileRoute("/api/sky/groups")({
  server: {
    handlers: {
      GET: ({ request }) =>
        runResponse(
          getSkyGroups().pipe(Effect.map((data) => Response.json(data, { headers: { "Cache-Control": "no-cache" } }))),
          request.signal,
        ),
    },
  },
});
