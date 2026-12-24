import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import emptyTile from "#/lib/atlas/empty-tile.json";
import { assetResponse, readAsset } from "#/lib/atlas/manifest.server";
import { getSnapshotResource } from "#/lib/atlas/map.server";
import { runResponse } from "#/lib/atlas/runtime.server";

export const Route = createFileRoute("/api/sky/tiles/$snapshotId/$")({
  server: {
    handlers: {
      GET: ({ params, request }) =>
        runResponse(
          Effect.gen(function* () {
            const key = yield* getSnapshotResource(params.snapshotId, params._splat || "");
            if (key) return yield* readAsset(key);
            return assetResponse(
              new Response(
                Uint8Array.from(atob(emptyTile.png), (char) => char.charCodeAt(0)),
                { headers: { "Content-Type": "image/png" } },
              ),
            );
          }),
          request.signal,
        ),
    },
  },
});
