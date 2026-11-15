import { createFileRoute } from "@tanstack/react-router";

import { retryProduct } from "#/lib/atlas/products.server";
import { runResponse } from "#/lib/atlas/runtime.server";

export const Route = createFileRoute("/api/sky/products/$productId/refresh")({
  server: {
    handlers: {
      POST: ({ request, params }) => runResponse(retryProduct(request, params.productId, true), request.signal),
    },
  },
});
