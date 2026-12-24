import { env } from "cloudflare:workers";
import { Cause, DateTime, Effect } from "effect";

import { DataError } from "#/lib/errors";

const UNAVAILABLE =
  "The observation catalog is temporarily unavailable. Wait a minute and retry. Previously loaded imagery can still be viewed; an unavailable catalog does not mean there are no observations.";

// Matches the `THROTTLE` binding in `alchemy.run.ts`.
const THROTTLE_PERIOD = 60;

class BodyTooLarge extends Error {}

const hex = (bytes: ArrayBuffer) =>
  Array.from(new Uint8Array(bytes))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");

export async function digest(value: string) {
  return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
}

/**
 * Hashes a visitor's address for one purpose. There are few enough IPv4 addresses to hash them all, so a plain hash could
 * be turned back into the address; without `ADDRESS_KEY`, this one cannot. See decision 0124.
 */
async function hashAddress(request: Request, purpose: string) {
  if (!env.ADDRESS_KEY) throw new Error("ADDRESS_KEY is not set.");
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(env.ADDRESS_KEY),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const address = request.headers.get("CF-Connecting-IP") ?? "unknown";
  return hex(await crypto.subtle.sign("HMAC", key, encoder.encode(`${purpose}:${address}`)));
}

// Quotas store this key, which changes daily, so neither an address nor a visitor's days can be told from them.
export function clientKey(request: Request, now: DateTime.Utc) {
  return hashAddress(request, DateTime.formatIsoDateUtc(now));
}

// Callers pass the binding, so tests and local runs without one are not throttled. A failing limiter never fails a
// request; it only skips the limit.
export const requireWithinLimit = Effect.fnUntraced(function* (
  limiter: Pick<RateLimit, "limit"> | undefined,
  request: Request,
  noun: string,
) {
  if (!limiter) return;
  const key = yield* Effect.promise(() => hashAddress(request, `throttle:${noun}`));
  const outcome = yield* Effect.tryPromise(() => limiter.limit({ key })).pipe(
    Effect.catch(() => Effect.succeed({ success: true })),
  );
  if (!outcome.success)
    return yield* new DataError({
      message: `Too many ${noun} requests. Wait a minute and retry.`,
      status: 429,
      retry_after_seconds: THROTTLE_PERIOD,
    });
});

function sameOrigin(request: Request) {
  return request.headers.get("origin") === new URL(request.url).origin;
}

export async function readBytes(stream: ReadableStream<Uint8Array>, limit: number) {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new BodyTooLarge();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export async function readJson(request: Request, noun: string, limit = 2048) {
  if (!sameOrigin(request)) throw new DataError({ message: `${noun} requests must come from this site.`, status: 403 });
  if (request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json")
    throw new DataError({ message: `Send a JSON ${noun.toLowerCase()} request.`, status: 415 });
  if (Number(request.headers.get("content-length")) > limit)
    throw new DataError({ message: `${noun} request is too large.`, status: 413 });
  if (!request.body) throw new DataError({ message: `Enter a ${noun.toLowerCase()} request.`, status: 400 });
  try {
    return JSON.parse(new TextDecoder().decode(await readBytes(request.body, limit))) as unknown;
  } catch (error) {
    if (error instanceof BodyTooLarge) throw new DataError({ message: `${noun} request is too large.`, status: 413 });
    throw new DataError({ message: `Invalid ${noun.toLowerCase()} request.`, status: 400 });
  }
}

export const requireOrigin = Effect.fnUntraced(function* (request: Request, noun: string) {
  if (!sameOrigin(request))
    return yield* new DataError({ message: `${noun} requests must come from this site.`, status: 403 });
});

export function edgeCache() {
  return typeof caches === "undefined" ? undefined : (caches as unknown as { default: Cache }).default;
}

// Cache failures never fail a request; they only skip reuse.
export const cacheMatch = (cache: Cache | undefined, key: Request) =>
  cache
    ? Effect.tryPromise(() => cache.match(key)).pipe(Effect.catch(() => Effect.succeed(undefined)))
    : Effect.succeed(undefined);

export const cachePut = (cache: Cache | undefined, key: Request, response: Response) =>
  cache
    ? Effect.tryPromise(() => cache.put(key, response.clone())).pipe(
        Effect.as(true),
        Effect.catch(() => Effect.succeed(false)),
      )
    : Effect.succeed(false);

export function errorResponse(error: DataError) {
  return Response.json(
    { error: error.message, ...(error.retry_at ? { retry_at: error.retry_at } : {}) },
    {
      status: error.status,
      headers: {
        "Cache-Control": "no-store",
        ...(error.retry_after_seconds !== undefined ? { "Retry-After": String(error.retry_after_seconds) } : {}),
      },
    },
  );
}

// Map expected errors to their responses and unexpected defects to a retryable 503.
export const toResponse = <R>(effect: Effect.Effect<Response, DataError, R>, message = UNAVAILABLE) =>
  effect.pipe(
    Effect.catchTag("AtlasDataError", (error) => Effect.succeed(errorResponse(error))),
    Effect.catchCause((cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.failCause(cause)
        : Effect.logError("Request failed.", cause).pipe(
            Effect.as(errorResponse(new DataError({ message, status: 503, retry_after_seconds: 60 }))),
          ),
    ),
  );

export function runPublic(effect: Effect.Effect<Response, DataError>, signal: AbortSignal, message?: string) {
  return Effect.runPromise(toResponse(effect, message), { signal });
}

const SECURITY_HEADERS = {
  "Content-Security-Policy": "frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
  "Permissions-Policy": "camera=(), geolocation=(), microphone=(), payment=(), usb=()",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Strict-Transport-Security": "max-age=31536000",
  "X-Content-Type-Options": "nosniff",
};

// Route-specific policies, such as sandboxed images, take precedence over the defaults.
export function secureResponse(response: Response) {
  if (response.status === 101) return response;
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) if (!headers.has(name)) headers.set(name, value);
  return new Response(response.body, { headers, status: response.status, statusText: response.statusText });
}
