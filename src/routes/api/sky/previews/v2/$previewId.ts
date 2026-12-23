import { createFileRoute } from "@tanstack/react-router";

import { runResponse } from "#/lib/atlas/runtime.server";
import { getLibraryPreview } from "#/lib/sky/previews.server";

export const Route = createFileRoute("/api/sky/previews/v2/$previewId")({
  server: {
    handlers: {
      GET: ({ request, params }) => runResponse(getLibraryPreview(request, params.previewId), request.signal),
    },
  },
});
