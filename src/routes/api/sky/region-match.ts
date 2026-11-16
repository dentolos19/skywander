import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import { getExactRegion } from "#/lib/atlas/regions.server";
import { runResponse } from "#/lib/atlas/runtime.server";

export const Route = createFileRoute("/api/sky/region-match")({
  server: {
    handlers: {
      GET: ({ request }) =>
        runResponse(
          getExactRegion(new URL(request.url).searchParams).pipe(
            Effect.map((data) => Response.json(data, { headers: { "Cache-Control": "no-store" } })),
          ),
          request.signal,
        ),
    },
  },
});
