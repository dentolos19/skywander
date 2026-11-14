import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import emptyTile from "#/lib/atlas/empty-tile.json";
import { readAtlasObject } from "#/lib/atlas/manifest.server";
import { getSnapshotResource } from "#/lib/atlas/map.server";
import { runResponse } from "#/lib/atlas/runtime.server";

export const Route = createFileRoute("/api/sky/tiles/$snapshotId/$")({
  server: {
    handlers: {
      GET: ({ params, request }) =>
        runResponse(
          Effect.gen(function* () {
            const key = yield* getSnapshotResource(params.snapshotId, params._splat || "");
            const response = key
              ? yield* readAtlasObject(key)
              : new Response(
                  Uint8Array.from(atob(emptyTile.png), (char) => char.charCodeAt(0)),
                  { headers: { "Content-Type": "image/png" } },
                );
            const headers = new Headers({
              "Content-Type": response.headers.get("Content-Type") || "application/octet-stream",
              "X-Content-Type-Options": "nosniff",
            });
            headers.set("Cache-Control", "public, max-age=31536000, immutable");
            const cacheStatus = response.headers.get("X-Image-Cache");
            if (cacheStatus) headers.set("X-Image-Cache", cacheStatus);
            return new Response(response.body, { headers });
          }),
          request.signal,
        ),
    },
  },
});
