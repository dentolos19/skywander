import { Effect, Schema } from "effect";

import { DataError } from "#/lib/errors";
import { imageUrl } from "#/lib/images";

const PhotoUrl = Schema.String.check(
  Schema.isPattern(/^https:\/\/(?:upload|thumb)\.wikimedia\.org\/wikipedia\/[^?#]+$/),
);
const ReferencePath = Schema.String.check(
  Schema.isPattern(/^(?:properties|Moc\.fits|Norder\d+\/(?:Allsky\.(?:jpg|png)|Dir\d+\/Npix\d+\.(?:jpg|png)))$/),
);

export const cachedImage = Effect.fn("cachedImage")(function* <E, R>(
  key: Request,
  load: Effect.Effect<Response, E, R>,
) {
  const cache = yield* Effect.tryPromise(() => caches.open("images")).pipe(
    Effect.catch(() => Effect.succeed(undefined)),
  );
  const cached = cache
    ? yield* Effect.tryPromise(() => cache.match(key)).pipe(Effect.catch(() => Effect.succeed(undefined)))
    : undefined;
  if (cached) {
    const headers = new Headers(cached.headers);
    headers.set("X-Image-Cache", "HIT");
    return new Response(cached.body, { headers });
  }
  const image = yield* load;
  if (
    image.status !== 200 ||
    !image.headers.get("Content-Type")?.startsWith("image/") ||
    !image.headers.get("Cache-Control")?.startsWith("public,")
  )
    return image;
  const saved = cache
    ? yield* Effect.tryPromise(() => cache.put(key, image.clone())).pipe(
        Effect.as(true),
        Effect.catch(() => Effect.succeed(false)),
      )
    : false;
  const headers = new Headers(image.headers);
  headers.set("X-Image-Cache", saved ? "MISS" : "BYPASS");
  return new Response(image.body, { headers });
});

export async function imageBytes(response: Response, maximum: number) {
  if (Number(response.headers.get("Content-Length")) > maximum || !response.body) {
    await response.body?.cancel();
    throw new Error("Invalid image body.");
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maximum) throw new Error("Image is too large.");
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

const loadRemoteImage = Effect.fn("loadRemoteImage")(function* (source: string, metadata = false) {
  return yield* Effect.tryPromise({
    try: async (signal) => {
      const response = await fetch(source, {
        headers: { "User-Agent": "SpaceTekong/1.0 (https://tekong.dennise.me)" },
        redirect: "manual",
        signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
      });
      const type = response.headers.get("Content-Type")?.split(";")[0].trim() || "application/octet-stream";
      if (!response.ok || (!metadata && !type.startsWith("image/"))) {
        await response.body?.cancel();
        throw new Error("Image unavailable.");
      }
      const bytes = await imageBytes(response, metadata ? 1_048_576 : 16_777_216);
      return new Response(bytes, {
        headers: {
          "Cache-Control": metadata ? "public, max-age=300" : "public, max-age=86400",
          "Content-Type": type,
          "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox",
          "X-Content-Type-Options": "nosniff",
        },
      });
    },
    catch: () => new DataError({ message: "The image is temporarily unavailable.", status: 502 }),
  });
});

export const getObjectImage = Effect.fn("getObjectImage")(function* (request: Request) {
  const input = yield* Schema.decodeUnknownEffect(PhotoUrl)(new URL(request.url).searchParams.get("url")).pipe(
    Effect.mapError(() => new DataError({ message: "Invalid object image address.", status: 400 })),
  );
  const source = yield* Schema.decodeUnknownEffect(PhotoUrl)(new URL(input).href).pipe(
    Effect.mapError(() => new DataError({ message: "Invalid object image address.", status: 400 })),
  );
  return yield* cachedImage(new Request(new URL(imageUrl(source), request.url)), loadRemoteImage(source));
});

export const getReferenceImage = Effect.fn("getReferenceImage")(function* (request: Request, path: string) {
  yield* Schema.decodeUnknownEffect(ReferencePath)(path).pipe(
    Effect.mapError(() => new DataError({ message: "Invalid reference sky resource.", status: 404 })),
  );
  const load = loadRemoteImage(
    `https://stpubdata.s3.us-east-1.amazonaws.com/mast/skybackgrounds/DSSColor/${path}`,
    path === "properties" || path === "Moc.fits",
  );
  if (path === "properties" || path === "Moc.fits") return yield* load;
  return yield* cachedImage(new Request(new URL(`/api/sky/reference/${path}`, request.url)), load);
});
