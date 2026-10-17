import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import { getAtlasPreview } from "#/lib/atlas/catalog.server";
import { AtlasDataError } from "#/lib/atlas/errors";
import { readAtlasObject } from "#/lib/atlas/manifest.server";
import { runResponse } from "#/lib/atlas/runtime.server";

export const Route = createFileRoute("/api/sky/frames/$frameId")({
  server: {
    handlers: {
      GET: ({ params, request }) =>
        runResponse(
          Effect.gen(function* () {
            const image = yield* readAtlasObject(yield* getAtlasPreview(params.frameId));
            if (!image.headers.get("Content-Type")?.startsWith("image/png")) {
              return yield* new AtlasDataError({ message: "The observation image is invalid.", status: 502 });
            }
            return new Response(image.body, {
              headers: {
                "Content-Type": "image/png",
                "Cache-Control": "no-cache",
                "X-Content-Type-Options": "nosniff",
              },
            });
          }),
          request.signal,
        ),
    },
  },
});
