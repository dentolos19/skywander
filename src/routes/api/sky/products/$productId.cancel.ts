import { createFileRoute } from "@tanstack/react-router";

import { cancelProduct } from "#/lib/atlas/products.server";
import { runMutation } from "#/lib/atlas/runtime.server";

export const Route = createFileRoute("/api/sky/products/$productId/cancel")({
  server: {
    handlers: { POST: ({ request, params }) => runMutation(cancelProduct(request, params.productId)) },
  },
});
