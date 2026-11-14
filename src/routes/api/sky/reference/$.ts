import { createFileRoute } from "@tanstack/react-router";

import { runResponse } from "#/lib/atlas/runtime.server";
import { getReferenceImage } from "#/lib/images.server";

export const Route = createFileRoute("/api/sky/reference/$")({
  server: {
    handlers: {
      GET: ({ request, params }) => runResponse(getReferenceImage(request, params._splat || ""), request.signal),
    },
  },
});
