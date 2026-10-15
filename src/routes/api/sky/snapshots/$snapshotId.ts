import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import { getMapSnapshot } from "#/lib/sky/map.server";
import { runResponse } from "#/lib/sky/runtime.server";

export const Route = createFileRoute("/api/sky/snapshots/$snapshotId")({
  server: {
    handlers: {
      GET: ({ params, request }) =>
        runResponse(
          getMapSnapshot(params.snapshotId).pipe(
            Effect.map((data) =>
              Response.json(data, { headers: { "Cache-Control": "public, max-age=31536000, immutable" } }),
            ),
          ),
          request.signal,
        ),
    },
  },
});
