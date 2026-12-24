import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import { readAsset } from "#/lib/atlas/manifest.server";
import { productAsset } from "#/lib/atlas/products.server";
import { runResponse } from "#/lib/atlas/runtime.server";

export const Route = createFileRoute("/api/sky/products/$productId/assets/$name")({
  server: {
    handlers: {
      GET: ({ request, params }) =>
        runResponse(
          Effect.gen(function* () {
            const key = yield* productAsset(params.productId, params.name);
            return yield* readAsset(key);
          }),
          request.signal,
        ),
    },
  },
});
