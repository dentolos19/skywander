import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import { getSkyGroups, getSkyObservations, resolveGroup } from "#/lib/sky/catalog.server";
import { runResponse } from "#/lib/sky/runtime.server";
import { decodeSelection } from "#/lib/sky/selection";

export const Route = createFileRoute("/api/sky/observations")({
  server: {
    handlers: {
      GET: ({ request }) =>
        runResponse(
          Effect.gen(function* () {
            const params = new URL(request.url).searchParams;
            const selection = yield* decodeSelection(Object.fromEntries(params));
            const group = yield* resolveGroup(yield* getSkyGroups(), selection);
            const page = yield* getSkyObservations(group, params.get("cursor") || undefined);
            return Response.json(page, { headers: { "Cache-Control": "no-cache" } });
          }),
          request.signal,
        ),
    },
  },
});
