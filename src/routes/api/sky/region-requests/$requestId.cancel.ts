import { createFileRoute } from "@tanstack/react-router";

import { cancelRegion } from "#/lib/atlas/regions.server";
import { runResponse } from "#/lib/atlas/runtime.server";

export const Route = createFileRoute("/api/sky/region-requests/$requestId/cancel")({
  server: {
    handlers: {
      POST: ({ request, params }) => runResponse(cancelRegion(request, params.requestId), request.signal),
    },
  },
});
