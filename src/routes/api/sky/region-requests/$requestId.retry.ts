import { createFileRoute } from "@tanstack/react-router";

import { requeueRegion } from "#/lib/atlas/regions.server";
import { runResponse } from "#/lib/atlas/runtime.server";

export const Route = createFileRoute("/api/sky/region-requests/$requestId/retry")({
  server: {
    handlers: {
      POST: ({ request, params }) => runResponse(requeueRegion(request, params.requestId, false), request.signal),
    },
  },
});
