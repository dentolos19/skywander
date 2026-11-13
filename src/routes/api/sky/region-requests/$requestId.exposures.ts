import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import { getRegionExposures } from "#/lib/atlas/exposures.server";
import { runResponse } from "#/lib/atlas/runtime.server";

export const Route = createFileRoute("/api/sky/region-requests/$requestId/exposures")({
  server: {
    handlers: {
      GET: ({ request, params }) =>
        runResponse(
          Effect.gen(function* () {
            const search = new URL(request.url).searchParams;
            const metadata = yield* getRegionExposures(
              params.requestId,
              search.get("snapshot") || undefined,
              search.get("generation") || undefined,
            );
            return Response.json(metadata, { headers: { "Cache-Control": "no-store" } });
          }),
          request.signal,
        ),
    },
  },
});
