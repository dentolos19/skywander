import { createFileRoute } from "@tanstack/react-router";
import { env } from "cloudflare:workers";
import { Effect } from "effect";

import { cacheMatch, cachePut, edgeCache, requireWithinLimit, runPublic } from "#/lib/http.server";
import { lookupName, normalizeName } from "#/lib/sky/lookup.server";

// Matches the `THROTTLE` binding in `alchemy.run.ts`.
const THROTTLE_PERIOD = 60;

const lookup = (request: Request) =>
  Effect.gen(function* () {
    const name = yield* normalizeName(new URL(request.url).searchParams.get("name"));
    const key = new Request(`https://lookup.cache.invalid/v1/?${new URLSearchParams({ name })}`);
    const cache = edgeCache();
    const hit = yield* cacheMatch(cache, key);
    if (hit) return hit;
    yield* requireWithinLimit(env.THROTTLE, request, THROTTLE_PERIOD, "object lookup");
    const position = yield* lookupName(name);
    // A name nobody knows today may be added later, so it is remembered for a shorter time.
    const response = Response.json(
      { position },
      { headers: { "Cache-Control": `public, max-age=${position ? 86_400 : 3600}` } },
    );
    yield* cachePut(cache, key, response);
    return response;
  });

export const Route = createFileRoute("/api/sky/lookup")({
  server: {
    handlers: {
      GET: ({ request }) => runPublic(lookup(request), request.signal, "The object lookup service is unavailable."),
    },
  },
});
