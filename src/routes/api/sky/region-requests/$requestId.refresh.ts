import { createFileRoute } from "@tanstack/react-router";

import { requeueRegion } from "#/lib/atlas/regions.server";
import { runMutation } from "#/lib/atlas/runtime.server";

export const Route = createFileRoute("/api/sky/region-requests/$requestId/refresh")({
  server: {
    handlers: {
      POST: ({ request, params }) => runMutation(requeueRegion(request, params.requestId, true)),
    },
  },
});
