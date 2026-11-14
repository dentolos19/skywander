import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import { getCandidateCutouts } from "#/lib/atlas/candidates.server";
import { readAtlasObject } from "#/lib/atlas/manifest.server";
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
            const response = yield* readAtlasObject(key);
            return new Response(response.body, {
              headers: {
                "Content-Type": "image/png",
                "X-Image-Cache": response.headers.get("X-Image-Cache") || "BYPASS",
                "X-Content-Type-Options": "nosniff",
                "Cache-Control": "public, max-age=31536000, immutable",
              },
            });
          }),
          request.signal,
        ),
    },
  },
});
