import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import { getRegionCandidates } from "#/lib/atlas/candidates.server";
import { runResponse } from "#/lib/atlas/runtime.server";

export const Route = createFileRoute("/api/sky/region-requests/$requestId/candidates")({
  server: {
    handlers: {
      GET: ({ request, params }) =>
        runResponse(
          getRegionCandidates(params.requestId, new URL(request.url).searchParams.get("snapshot")).pipe(
            Effect.map((data) => Response.json(data, { headers: { "Cache-Control": "no-store" } })),
          ),
          request.signal,
        ),
    },
  },
});
