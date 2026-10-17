import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import { getAtlasManifest } from "#/lib/atlas/catalog.server";
import { runResponse } from "#/lib/atlas/runtime.server";
import { decodeSelection } from "#/lib/atlas/selection";

export const Route = createFileRoute("/api/sky/manifest")({
  server: {
    handlers: {
      GET: ({ request }) =>
        runResponse(
          Effect.gen(function* () {
            const selection = yield* decodeSelection(Object.fromEntries(new URL(request.url).searchParams));
            const manifest = yield* getAtlasManifest(selection);
            return Response.json(manifest, { headers: { "Cache-Control": "no-cache" } });
          }),
          request.signal,
        ),
    },
  },
});
