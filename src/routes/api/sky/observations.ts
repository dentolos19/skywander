import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import { getAtlasGroups, getAtlasObservations, resolveGroup } from "#/lib/atlas/catalog.server";
import { runResponse } from "#/lib/atlas/runtime.server";
import { decodeSelection } from "#/lib/atlas/selection";

export const Route = createFileRoute("/api/sky/observations")({
  server: {
    handlers: {
      GET: ({ request }) =>
        runResponse(
          Effect.gen(function* () {
            const params = new URL(request.url).searchParams;
            const selection = yield* decodeSelection(Object.fromEntries(params));
            const group = yield* resolveGroup(yield* getAtlasGroups(), selection);
            const page = yield* getAtlasObservations(group, params.get("cursor") || undefined);
            return Response.json(page, { headers: { "Cache-Control": "no-cache" } });
          }),
          request.signal,
        ),
    },
  },
});
