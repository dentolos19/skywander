import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import { cacheMatch, cachePut, edgeCache, runPublic } from "#/lib/http.server";
import { fetchOverlay, normalizeOverlayQuery } from "#/lib/sky/overlays.server";

export const overlay = (request: Request) =>
  Effect.gen(function* () {
    const query = yield* normalizeOverlayQuery(Object.fromEntries(new URL(request.url).searchParams));
    // Catalogue answers depend only on the query, so repeats come from the edge cache.
    const key = new Request(
      `https://overlay.cache.invalid/v3/?${new URLSearchParams(query as unknown as Record<string, string>)}`,
    );
    const cache = edgeCache();
    const hit = yield* cacheMatch(cache, key);
    if (hit) return hit;
    const result = yield* fetchOverlay(query);
    const response = Response.json(result, { headers: { "Cache-Control": "public, max-age=86400" } });
    yield* cachePut(cache, key, response);
    return response;
  });

export const Route = createFileRoute("/api/sky/overlay")({
  server: {
    handlers: {
      GET: ({ request }) =>
        runPublic(
          overlay(request),
          request.signal,
          "The catalogue overlay is temporarily unavailable. Try again shortly.",
        ),
    },
  },
});
