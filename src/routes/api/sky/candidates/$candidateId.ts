import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import { getCandidate } from "#/lib/atlas/candidates.server";
import { runResponse } from "#/lib/atlas/runtime.server";

export const Route = createFileRoute("/api/sky/candidates/$candidateId")({
  server: {
    handlers: {
      GET: ({ params, request }) =>
        runResponse(
          getCandidate(params.candidateId).pipe(
            Effect.map((data) => Response.json(data, { headers: { "Cache-Control": "no-cache" } })),
          ),
          request.signal,
        ),
    },
  },
});
