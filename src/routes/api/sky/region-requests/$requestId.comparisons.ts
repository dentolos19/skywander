import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import { getComparisons } from "#/lib/atlas/comparison.server";
import { runResponse } from "#/lib/atlas/runtime.server";

export const Route = createFileRoute("/api/sky/region-requests/$requestId/comparisons")({
  server: {
    handlers: {
      GET: ({ request, params }) =>
        runResponse(
          getComparisons(
            params.requestId,
            new URL(request.url).searchParams.get("snapshot"),
            new URL(request.url).searchParams.get("compare_snapshot"),
          ).pipe(Effect.map((data) => Response.json(data, { headers: { "Cache-Control": "no-store" } }))),
          request.signal,
        ),
    },
  },
});
