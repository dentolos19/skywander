import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import { estimateRegion } from "#/lib/atlas/regions.server";
import { runResponse } from "#/lib/atlas/runtime.server";

export const Route = createFileRoute("/api/sky/region-estimate")({
  server: {
    handlers: {
      GET: ({ request }) =>
        runResponse(
          estimateRegion(new URL(request.url).searchParams).pipe(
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
