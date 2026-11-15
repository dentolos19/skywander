import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import { readAtlasObject } from "#/lib/atlas/manifest.server";
import { productAsset } from "#/lib/atlas/products.server";
import { runResponse } from "#/lib/atlas/runtime.server";

export const Route = createFileRoute("/api/sky/products/$productId/assets/$name")({
  server: {
    handlers: {
      GET: ({ request, params }) =>
        runResponse(
          Effect.gen(function* () {
            const key = yield* productAsset(params.productId, params.name);
            const response = yield* readAtlasObject(key);
            return new Response(response.body, {
              headers: {
                "Content-Type": response.headers.get("Content-Type") || "application/octet-stream",
                "X-Content-Type-Options": "nosniff",
                "Cache-Control": "public, max-age=31536000, immutable",
              },
            });
          }),
          request.signal,
        ),
    },
  },
});
