import { createFileRoute } from "@tanstack/react-router";

import { cancelRegion } from "#/lib/atlas/regions.server";
import { runMutation } from "#/lib/atlas/runtime.server";

export const Route = createFileRoute("/api/sky/region-requests/$requestId/cancel")({
  server: {
    handlers: {
      POST: ({ request, params }) => runMutation(cancelRegion(request, params.requestId)),
    },
  },
});
