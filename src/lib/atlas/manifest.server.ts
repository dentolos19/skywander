import { env } from "cloudflare:workers";
import { Context, Effect, Layer } from "effect";

import { DataError } from "../errors";
import { cachedImage } from "../images.server";

export class AtlasStorage extends Context.Service<
  AtlasStorage,
  {
    read(key: string): Effect.Effect<Response, DataError>;
  }
>()("skywander/atlas/AtlasStorage") {
  static readonly layer = Layer.succeed(
    AtlasStorage,
    AtlasStorage.of({
      read: Effect.fn("AtlasStorage.read")(function* (key: string) {
        const bucket = env.BUCKET as R2Bucket | undefined;
        if (!bucket)
          return yield* new DataError({
            message:
              "Saved imagery storage is not configured. Report this to the site maintainer; reprocessing the region will not resolve it.",
            status: 503,
          });
        const load = Effect.gen(function* () {
          const object = yield* Effect.tryPromise({
            try: () => bucket.get(key),
            catch: () =>
              new DataError({
                message:
                  "Saved imagery storage could not be reached. Wait a minute and reopen the region; no reprocessing is needed.",
                status: 503,
                retry_after_seconds: 60,
              }),
          });
          if (!object)
            return yield* new DataError({
              message: "The observation data has not been published yet.",
              status: 404,
            });
          const headers = new Headers();
          object.writeHttpMetadata(headers);
          headers.set("Content-Length", String(object.size));
          if (headers.get("Content-Type")?.startsWith("image/"))
            headers.set("Cache-Control", "public, max-age=31536000, immutable");
          return new Response(object.body, { headers });
        });
        // The cache key only needs to be a stable URL; it is never fetched.
        const address = `https://objects.skywander.internal/${key.split("/").map(encodeURIComponent).join("/")}`;
        return yield* /\.(?:png|jpe?g|webp|gif|avif)$/i.test(key) ? cachedImage(new Request(address), load) : load;
      }),
    }),
  );
}

/** Answers with an image or file that never changes at its address. */
export function assetResponse(source: Response) {
  const headers = new Headers({
    "Cache-Control": "public, max-age=31536000, immutable",
    "Content-Type": source.headers.get("Content-Type") || "application/octet-stream",
    "X-Content-Type-Options": "nosniff",
  });
  const cacheStatus = source.headers.get("X-Image-Cache");
  if (cacheStatus) headers.set("X-Image-Cache", cacheStatus);
  return new Response(source.body, { headers });
}

export const readAsset = Effect.fn("readAsset")(function* (key: string) {
  const storage = yield* AtlasStorage;
  return assetResponse(yield* storage.read(key));
});
