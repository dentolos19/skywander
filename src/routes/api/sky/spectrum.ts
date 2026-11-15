import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import { atlasErrorResponse } from "#/lib/atlas/runtime.server";
import { isCacheableSpectrum } from "#/lib/atlas/spectrum";
import { localSpectrumUrl, normalizeSpectrumQuery, readSpectrumReply } from "#/lib/atlas/spectrum.server";
import { spectrumWorker } from "#/lib/atlas/worker";
import { DataError } from "#/lib/errors";

// An explicitly configured development server is useful where containers cannot run.
const LOCAL_URL = localSpectrumUrl(import.meta.env.DEV, import.meta.env.VITE_SPECTRUM_PORT);

// Bump when measurement, reply shape or cache policy changes so stale answers are not reused.
const CACHE_VERSION = "v11";

const run = (query: string) =>
  Effect.tryPromise({
    try: async () => {
      if (LOCAL_URL) {
        const response = await fetch(`${LOCAL_URL}?${query}`, { signal: AbortSignal.timeout(270_000) });
        return { status: response.status, body: await response.text() };
      }
      return await spectrumWorker().spectrum(query);
    },
    catch: (error) =>
      new DataError({
        message: `The spectrum could not be read right now (${String(error instanceof Error ? error.message : error).slice(0, 120)}).`,
        status: 502,
      }),
  });

const spectrum = (request: Request) =>
  Effect.gen(function* () {
    const query = yield* normalizeSpectrumQuery(Object.fromEntries(new URL(request.url).searchParams));
    // Results depend only on the sky position and dates, so repeat requests are served from the edge cache.
    const key = new Request(`https://spectrum.cache.invalid/${CACHE_VERSION}/?${query}`);
    const cache = typeof caches === "undefined" ? undefined : (caches as unknown as { default: Cache }).default;
    const hit = cache
      ? yield* Effect.tryPromise(() => cache.match(key)).pipe(Effect.catch(() => Effect.succeed(undefined)))
      : undefined;
    if (hit) return hit;
    const result = yield* run(query).pipe(Effect.flatMap(readSpectrumReply));
    // A partial read must remain retryable even when other exposures produced points.
    const cacheable = isCacheableSpectrum(result);
    const response = Response.json(result, {
      headers: { "Cache-Control": cacheable ? "public, max-age=3600" : "no-store" },
    });
    if (cacheable && cache)
      yield* Effect.tryPromise(() => cache.put(key, response.clone())).pipe(Effect.catch(() => Effect.void));
    return response;
  }).pipe(Effect.catchTag("AtlasDataError", (error) => Effect.succeed(atlasErrorResponse(error))));

export const Route = createFileRoute("/api/sky/spectrum")({
  server: { handlers: { GET: ({ request }) => Effect.runPromise(spectrum(request), { signal: request.signal }) } },
});
