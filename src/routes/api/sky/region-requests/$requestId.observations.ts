import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import { regionObservations } from "#/lib/atlas/regions.server";
import { runResponse } from "#/lib/atlas/runtime.server";

export const Route = createFileRoute("/api/sky/region-requests/$requestId/observations")({
  server: {
    handlers: {
      GET: ({ request, params }) => {
        const search = new URL(request.url).searchParams;
        return runResponse(
          regionObservations(
            params.requestId,
            search.get("generation"),
            search.get("offset"),
            search.get("snapshot"),
          ).pipe(Effect.map((data) => Response.json(data, { headers: { "Cache-Control": "no-store" } }))),
          request.signal,
        );
      },
    },
  },
});
