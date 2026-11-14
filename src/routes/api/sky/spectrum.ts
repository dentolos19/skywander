import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import { atlasErrorResponse } from "#/lib/atlas/runtime.server";
import { isCacheableSpectrum } from "#/lib/atlas/spectrum";
import { normalizeSpectrumQuery, readSpectrumReply } from "#/lib/atlas/spectrum.server";
import { spectrumWorker } from "#/lib/atlas/worker";
import { DataError } from "#/lib/errors";

// Vite dev mode can run without containers (Windows): talk to src-worker/spectrum_server.py instead.
// VITE_SPECTRUM_PORT picks another port when 8765 is taken (for example by a second checkout).
const LOCAL_URL = import.meta.env.DEV
  ? `http://127.0.0.1:${Number(import.meta.env.VITE_SPECTRUM_PORT) || 8765}/spectrum`
  : undefined;

// Bump when the spectrum measurement or reply shape changes so stale cached answers are not reused.
const CACHE_VERSION = "v6";

const run = (query: string) =>
  Effect.tryPromise({
    try: async () => {
      if (LOCAL_URL) {
        const response = await fetch(`${LOCAL_URL}?${query}`, { signal: AbortSignal.timeout(150_000) });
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
    const hit = yield* Effect.promise(async () => cache?.match(key));
    if (hit) return hit;
    const result = yield* run(query).pipe(Effect.flatMap(readSpectrumReply));
    // Never cache an answer where unreadable exposures left no point: that is a failure, not a result.
    const cacheable = isCacheableSpectrum(result);
    const response = Response.json(result, {
      headers: { "Cache-Control": cacheable ? "public, max-age=3600" : "no-store" },
    });
    if (cacheable) yield* Effect.promise(async () => cache?.put(key, response.clone()));
    return response;
  }).pipe(Effect.catchTag("AtlasDataError", (error) => Effect.succeed(atlasErrorResponse(error))));

export const Route = createFileRoute("/api/sky/spectrum")({
  server: { handlers: { GET: ({ request }) => Effect.runPromise(spectrum(request), { signal: request.signal }) } },
});
