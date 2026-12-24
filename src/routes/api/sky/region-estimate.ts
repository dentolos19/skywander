import { createFileRoute } from "@tanstack/react-router";
import { env } from "cloudflare:workers";
import { Effect } from "effect";

import { estimateRegion } from "#/lib/atlas/regions.server";
import { runResponse } from "#/lib/atlas/runtime.server";
import { requireWithinLimit } from "#/lib/http.server";

export const Route = createFileRoute("/api/sky/region-estimate")({
  server: {
    handlers: {
      GET: ({ request }) =>
        runResponse(
          estimateRegion(
            new URL(request.url).searchParams,
            requireWithinLimit(env.REQUEST_LIMIT, request, "observation availability"),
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
