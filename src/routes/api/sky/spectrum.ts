import { createFileRoute } from "@tanstack/react-router";
import { env } from "cloudflare:workers";
import { Effect } from "effect";

import { spectrumWorker } from "#/lib/atlas/backend";
import { containerFailure } from "#/lib/atlas/container-errors";
import { isCacheableSpectrum } from "#/lib/atlas/spectrum";
import { localSpectrumUrl, normalizeSpectrumQuery, readSpectrumReply } from "#/lib/atlas/spectrum.server";
import { DataError } from "#/lib/errors";
import { cacheMatch, cachePut, edgeCache, requireWithinLimit, runPublic } from "#/lib/http.server";

// An explicitly configured development server is useful where containers cannot run.
const LOCAL_URL = localSpectrumUrl(import.meta.env.DEV, import.meta.env.VITE_SPECTRUM_PORT);

// Bump when measurement, reply shape or cache policy changes so stale answers are not reused.
const CACHE_VERSION = "v11";

// Matches the `THROTTLE` binding in `alchemy.run.ts`.
const THROTTLE_PERIOD = 60;

const run = (query: string) =>
  Effect.tryPromise({
    try: async () => {
      if (LOCAL_URL) {
        const response = await fetch(`${LOCAL_URL}?${query}`, { signal: AbortSignal.timeout(270_000) });
        return { status: response.status, body: await response.text() };
      }
      return await spectrumWorker().spectrum(query);
    },
    catch: (error) => new DataError(containerFailure(error)),
  });

const spectrum = (request: Request) =>
  Effect.gen(function* () {
    const query = yield* normalizeSpectrumQuery(Object.fromEntries(new URL(request.url).searchParams));
    // Results depend only on the sky position and dates, so repeat requests are served from the edge cache.
    const key = new Request(`https://spectrum.cache.invalid/${CACHE_VERSION}/?${query}`);
    const cache = edgeCache();
    const hit = yield* cacheMatch(cache, key);
    if (hit) return hit;
    // Only a cache miss wakes the container, so cached answers are never throttled.
    yield* requireWithinLimit(env.THROTTLE, request, THROTTLE_PERIOD, "spectrum");
    const result = yield* run(query).pipe(Effect.flatMap(readSpectrumReply));
    // A partial read must remain retryable even when other exposures produced points.
    const cacheable = isCacheableSpectrum(result);
    const response = Response.json(result, {
      headers: { "Cache-Control": cacheable ? "public, max-age=3600" : "no-store" },
    });
    if (cacheable) yield* cachePut(cache, key, response);
    return response;
  });

export const Route = createFileRoute("/api/sky/spectrum")({
  server: {
    handlers: {
      GET: ({ request }) =>
        runPublic(spectrum(request), request.signal, "The spectrum is temporarily unavailable. Try again shortly."),
    },
  },
});
