import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import { getMapComparison } from "#/lib/atlas/map.server";
import { runResponse } from "#/lib/atlas/runtime.server";

export const Route = createFileRoute("/api/sky/map/$comparisonId")({
  server: {
    handlers: {
      GET: ({ params, request }) =>
        runResponse(
          getMapComparison(params.comparisonId).pipe(
            Effect.map((data) =>
              Response.json(data, { headers: { "Cache-Control": "public, max-age=31536000, immutable" } }),
            ),
          ),
          request.signal,
        ),
    },
  },
});
