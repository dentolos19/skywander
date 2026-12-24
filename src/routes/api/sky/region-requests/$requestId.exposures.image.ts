import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import { getExposureImage } from "#/lib/atlas/exposures.server";
import { readAsset } from "#/lib/atlas/manifest.server";
import { runResponse } from "#/lib/atlas/runtime.server";

export const Route = createFileRoute("/api/sky/region-requests/$requestId/exposures/image")({
  server: {
    handlers: {
      GET: ({ request, params }) =>
        runResponse(
          Effect.gen(function* () {
            const key = yield* getExposureImage(
              params.requestId,
              new URL(request.url).searchParams.get("generation") || "",
            );
            return yield* readAsset(key);
          }),
          request.signal,
        ),
    },
  },
});
