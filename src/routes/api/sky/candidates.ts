import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import { decodeCandidateFilter, getCandidates } from "#/lib/atlas/candidates.server";
import { runResponse } from "#/lib/atlas/runtime.server";

export const Route = createFileRoute("/api/sky/candidates")({
  server: {
    handlers: {
      GET: ({ request }) =>
        runResponse(
          Effect.gen(function* () {
            const filter = yield* decodeCandidateFilter(Object.fromEntries(new URL(request.url).searchParams));
            const candidates = yield* getCandidates(filter);
            return Response.json(candidates, { headers: { "Cache-Control": "no-cache" } });
          }),
          request.signal,
        ),
    },
  },
});
