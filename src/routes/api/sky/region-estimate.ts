import { createFileRoute } from "@tanstack/react-router";
import { env } from "cloudflare:workers";
import { Effect } from "effect";

import { estimateRegion } from "#/lib/atlas/regions.server";
import { runResponse } from "#/lib/atlas/runtime.server";
import { requireWithinLimit } from "#/lib/http.server";

// Matches the `THROTTLE` binding in `alchemy.run.ts`.
const THROTTLE_PERIOD = 60;

export const Route = createFileRoute("/api/sky/region-estimate")({
  server: {
    handlers: {
      GET: ({ request }) =>
        runResponse(
          estimateRegion(
            new URL(request.url).searchParams,
            requireWithinLimit(env.THROTTLE, request, THROTTLE_PERIOD, "observation availability"),
          ).pipe(
            Effect.map((data) =>
              Response.json(data, {
                headers: { "Cache-Control": "regions" in data ? "no-store" : "private, max-age=300" },
              }),
            ),
          ),
          request.signal,
        ),
    },
  },
});
