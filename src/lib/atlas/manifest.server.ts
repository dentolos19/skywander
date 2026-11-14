import { AwsClient } from "aws4fetch";
import { env } from "cloudflare:workers";
import { Context, Effect, Layer, Schema } from "effect";

import { DataError } from "../errors";
import { cachedImage } from "../images.server";

const StorageConfig = Schema.Struct({
  AWS_ENDPOINT_URL_S3: Schema.NonEmptyString,
  AWS_ACCESS_KEY_ID: Schema.NonEmptyString,
  AWS_SECRET_ACCESS_KEY: Schema.NonEmptyString,
  AWS_REGION: Schema.optional(Schema.String),
});

export class AtlasStorage extends Context.Service<
  AtlasStorage,
  {
    read(key: string): Effect.Effect<Response, DataError>;
  }
>()("tekong/atlas/AtlasStorage") {
  static readonly layer = Layer.succeed(
    AtlasStorage,
    AtlasStorage.of({
      read: Effect.fn("AtlasStorage.read")(function* (key: string) {
        const config = yield* Schema.decodeUnknownEffect(StorageConfig)(env).pipe(
          Effect.mapError(() => new DataError({ message: "Observation storage is not configured.", status: 503 })),
        );
        const client = new AwsClient({
          accessKeyId: config.AWS_ACCESS_KEY_ID,
          secretAccessKey: config.AWS_SECRET_ACCESS_KEY,
          region: config.AWS_REGION || "us-east-1",
          service: "s3",
          retries: 0,
        });
        const path = ["main", ...key.split("/")].map(encodeURIComponent).join("/");
        const address = `${config.AWS_ENDPOINT_URL_S3.replace(/\/$/, "")}/${path}`;
        const load = Effect.gen(function* () {
          const response = yield* Effect.tryPromise({
            try: (signal) =>
              client.fetch(address, {
                signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
                redirect: "manual",
              }),
            catch: () => new DataError({ message: "Observations are temporarily unavailable.", status: 503 }),
          });
          if (response.status === 404)
            return yield* new DataError({
              message: "The observation data has not been published yet.",
              status: 404,
            });
          if (!response.ok)
            return yield* new DataError({ message: "Observation storage could not be read.", status: 503 });
          const headers = new Headers(response.headers);
          if (headers.get("Content-Type")?.startsWith("image/")) {
            headers.set("Cache-Control", "public, max-age=31536000, immutable");
            headers.delete("Set-Cookie");
          }
          return new Response(response.body, { headers });
        });
        return yield* /\.(?:png|jpe?g|webp|gif|avif)$/i.test(key) ? cachedImage(new Request(address), load) : load;
      }),
    }),
  );
}

export const readAtlasObject = Effect.fn("readAtlasObject")(function* (key: string) {
  const storage = yield* AtlasStorage;
  return yield* storage.read(key);
});
