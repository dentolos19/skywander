import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import { getRegionRequest } from "#/lib/atlas/regions.server";
import { runResponse } from "#/lib/atlas/runtime.server";

export const Route = createFileRoute("/api/sky/region-requests/$requestId")({
  server: {
    handlers: {
      GET: ({ request, params }) =>
        runResponse(
          getRegionRequest(params.requestId).pipe(
            Effect.map((data) => Response.json(data, { headers: { "Cache-Control": "no-store" } })),
          ),
          request.signal,
        ),
    },
  },
});
