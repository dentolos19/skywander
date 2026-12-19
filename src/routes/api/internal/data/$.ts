import { createFileRoute } from "@tanstack/react-router";
import { env } from "cloudflare:workers";

import { serveBindings } from "#/lib/atlas/data-bridge.server";

// Host-run Python (`just worker`, `just index`) reaches the local D1 and R2 here. Production builds answer 404;
// the deployed container uses the `outboundByHost` bridge instead.
function handle({ request, params }: { request: Request; params: { _splat?: string } }) {
  const host = new URL(request.url).hostname;
  if (!import.meta.env.DEV || !["localhost", "127.0.0.1", "[::1]"].includes(host))
    return new Response("Not Found", { status: 404 });
  return serveBindings(request, params._splat ?? "", env);
}

export const Route = createFileRoute("/api/internal/data/$")({
  server: {
    handlers: { GET: handle, HEAD: handle, POST: handle, PUT: handle, DELETE: handle },
  },
});
