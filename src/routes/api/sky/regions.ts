import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import { createRegion, listRegions } from "#/lib/atlas/regions.server";
import { runResponse } from "#/lib/atlas/runtime.server";

export const Route = createFileRoute("/api/sky/regions")({
  server: {
    handlers: {
      GET: ({ request }) =>
        runResponse(
          listRegions(new URL(request.url).searchParams.get("cursor")).pipe(
            Effect.map((data) => Response.json(data, { headers: { "Cache-Control": "no-store" } })),
          ),
          request.signal,
        ),
      POST: ({ request }) => runResponse(createRegion(request), request.signal),
    },
  },
});
