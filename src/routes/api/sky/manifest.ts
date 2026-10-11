import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import { getSkyManifest } from "#/lib/sky/catalog.server";
import { runResponse } from "#/lib/sky/runtime.server";
import { decodeSelection } from "#/lib/sky/selection";

export const Route = createFileRoute("/api/sky/manifest")({
  server: {
    handlers: {
      GET: ({ request }) =>
        runResponse(
          Effect.gen(function* () {
            const selection = yield* decodeSelection(Object.fromEntries(new URL(request.url).searchParams));
            const manifest = yield* getSkyManifest(selection);
            return Response.json(manifest, { headers: { "Cache-Control": "no-cache" } });
          }),
          request.signal,
        ),
    },
  },
});
