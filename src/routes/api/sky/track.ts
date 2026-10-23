import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import { getAtlasTrack } from "#/lib/atlas/catalog.server";
import { runResponse } from "#/lib/atlas/runtime.server";
import { decodeTrackSelection } from "#/lib/atlas/track";

export const Route = createFileRoute("/api/sky/track")({
  server: {
    handlers: {
      GET: ({ request }) =>
        runResponse(
          Effect.gen(function* () {
            const selection = yield* decodeTrackSelection(Object.fromEntries(new URL(request.url).searchParams));
            const track = yield* getAtlasTrack(selection);
            return Response.json(track, { headers: { "Cache-Control": "no-cache" } });
          }),
          request.signal,
        ),
    },
  },
});
