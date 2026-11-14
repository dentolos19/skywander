import { createFileRoute } from "@tanstack/react-router";

import { runResponse } from "#/lib/atlas/runtime.server";
import { getObjectImage } from "#/lib/images.server";

export const Route = createFileRoute("/api/sky/images")({
  server: {
    handlers: {
      GET: ({ request }) => runResponse(getObjectImage(request), request.signal),
    },
  },
});
