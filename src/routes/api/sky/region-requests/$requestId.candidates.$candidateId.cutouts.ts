import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import { getCandidateCutouts } from "#/lib/atlas/candidates.server";
import { readAsset } from "#/lib/atlas/manifest.server";
import { runResponse } from "#/lib/atlas/runtime.server";

export const Route = createFileRoute("/api/sky/region-requests/$requestId/candidates/$candidateId/cutouts")({
  server: {
    handlers: {
      GET: ({ request, params }) =>
        runResponse(
          Effect.gen(function* () {
            const key = yield* getCandidateCutouts(
              params.requestId,
              new URL(request.url).searchParams.get("generation") || "",
              params.candidateId,
            );
            return yield* readAsset(key);
          }),
          request.signal,
        ),
    },
  },
});
