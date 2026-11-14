import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import { atlasErrorResponse } from "#/lib/atlas/runtime.server";
import { fetchOverlay, normalizeOverlayQuery } from "#/lib/sky/overlays.server";

export const overlay = (request: Request) =>
  Effect.gen(function* () {
    const query = yield* normalizeOverlayQuery(Object.fromEntries(new URL(request.url).searchParams));
    // Catalogue answers depend only on the query, so repeats come from the edge cache.
    const key = new Request(
      `https://overlay.cache.invalid/v3/?${new URLSearchParams(query as unknown as Record<string, string>)}`,
    );
    const cache = typeof caches === "undefined" ? undefined : (caches as unknown as { default: Cache }).default;
    const hit = cache
      ? yield* Effect.tryPromise(() => cache.match(key)).pipe(Effect.catch(() => Effect.succeed(undefined)))
      : undefined;
    if (hit) return hit;
    const result = yield* fetchOverlay(query);
    const response = Response.json(result, { headers: { "Cache-Control": "public, max-age=86400" } });
    if (cache) yield* Effect.tryPromise(() => cache.put(key, response.clone())).pipe(Effect.catch(() => Effect.void));
    return response;
  }).pipe(Effect.catchTag("AtlasDataError", (error) => Effect.succeed(atlasErrorResponse(error))));

export const Route = createFileRoute("/api/sky/overlay")({
  server: { handlers: { GET: ({ request }) => Effect.runPromise(overlay(request), { signal: request.signal }) } },
});
