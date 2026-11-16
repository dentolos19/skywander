import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import { getProcessingQuota } from "#/lib/atlas/regions.server";
import { runResponse } from "#/lib/atlas/runtime.server";

export const Route = createFileRoute("/api/sky/processing-quota")({
  server: {
    handlers: {
      GET: ({ request }) =>
        runResponse(
          getProcessingQuota(request).pipe(
            Effect.map((data) => Response.json(data, { headers: { "Cache-Control": "private, no-store" } })),
          ),
          request.signal,
        ),
    },
  },
});
