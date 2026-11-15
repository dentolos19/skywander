import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import { getProduct } from "#/lib/atlas/products.server";
import { runResponse } from "#/lib/atlas/runtime.server";

export const Route = createFileRoute("/api/sky/products/$productId")({
  server: {
    handlers: {
      GET: ({ request, params }) =>
        runResponse(
          getProduct(params.productId).pipe(
            Effect.map((data) => Response.json(data, { headers: { "Cache-Control": "no-store" } })),
          ),
          request.signal,
        ),
    },
  },
});
