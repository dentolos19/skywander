import { createFileRoute } from "@tanstack/react-router";

import { runResponse } from "#/lib/atlas/runtime.server";
import { getLibraryPreview } from "#/lib/sky/previews.server";

// Pages opened before the color previews still ask for this address.
export const Route = createFileRoute("/api/sky/previews/v1/$previewId")({
  server: {
    handlers: {
      GET: ({ request, params }) => runResponse(getLibraryPreview(request, params.previewId), request.signal),
    },
  },
});
