import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import { createProduct, listProducts } from "#/lib/atlas/products.server";
import { runResponse } from "#/lib/atlas/runtime.server";

export const Route = createFileRoute("/api/sky/products")({
  server: {
    handlers: {
      GET: ({ request }) =>
        runResponse(
          listProducts().pipe(Effect.map((data) => Response.json(data, { headers: { "Cache-Control": "no-store" } }))),
          request.signal,
        ),
      POST: ({ request }) => runResponse(createProduct(request), request.signal),
    },
  },
});
