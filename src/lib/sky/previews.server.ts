import { Effect } from "effect";

import { DataError } from "#/lib/errors";
import { cachedImage, imageBytes } from "#/lib/images.server";
import { objectPreview, previewSources, SKY_LIBRARY } from "#/lib/sky/library";

const previews = new Map(
  SKY_LIBRARY[0].objects.map((object) => [objectPreview(object).split("/").at(-1)!, previewSources(object)]),
);
const MAX_BYTES = 1_048_576;
const CACHE_CONTROL = "public, max-age=2592000, immutable";
// The red-band stand-in is kept for a day, so the color image takes over once its service recovers.
const STAND_IN_CACHE_CONTROL = "public, max-age=86400";

function validPreview(bytes: Uint8Array) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return false;
  for (let offset = 2; offset + 8 < bytes.length;) {
    if (bytes[offset++] !== 0xff) return false;
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === 0xda || marker === 0xd9) return false;
    const length = (bytes[offset] << 8) | bytes[offset + 1];
    if (length < 2 || offset + length > bytes.length) return false;
    if ([0xc0, 0xc1, 0xc2].includes(marker))
      return (
        length >= 8 &&
        ((bytes[offset + 3] << 8) | bytes[offset + 4]) === 320 &&
        ((bytes[offset + 5] << 8) | bytes[offset + 6]) === 480 &&
        bytes.at(-2) === 0xff &&
        bytes.at(-1) === 0xd9
      );
    offset += length;
  }
  return false;
}

const loadPreview = (source: string, seconds: number, cacheControl: string) =>
  Effect.tryPromise({
    try: async (signal) => {
      const response = await fetch(source, {
        redirect: "manual",
        signal: AbortSignal.any([signal, AbortSignal.timeout(seconds * 1000)]),
      });
      if (!response.ok || response.headers.get("Content-Type")?.split(";")[0].trim() !== "image/jpeg") {
        await response.body?.cancel();
        throw new Error("Invalid preview response.");
      }
      const bytes = await imageBytes(response, MAX_BYTES);
      if (!validPreview(bytes)) throw new Error("Invalid preview image.");
      return new Response(bytes, {
        headers: {
          "Cache-Control": cacheControl,
          "Content-Type": "image/jpeg",
          "X-Content-Type-Options": "nosniff",
        },
      });
    },
    catch: () => new DataError({ message: "The Library preview is temporarily unavailable.", status: 502 }),
  });

export const getLibraryPreview = Effect.fn("getLibraryPreview")(function* (request: Request, id: string) {
  const sources = previews.get(id);
  if (!sources) return yield* new DataError({ message: "Unknown Library preview.", status: 404 });
  const key = new Request(new URL(`/api/sky/previews/v2/${id}`, request.url));
  return yield* cachedImage(
    key,
    loadPreview(sources.color, 15, CACHE_CONTROL).pipe(
      Effect.catch(() => loadPreview(sources.red, 45, STAND_IN_CACHE_CONTROL)),
    ),
  );
});
