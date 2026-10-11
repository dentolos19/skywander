import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import { getSkyPreview } from "#/lib/sky/catalog.server";
import { SkyDataError } from "#/lib/sky/errors";
import { readSkyObject } from "#/lib/sky/manifest.server";
import { runResponse } from "#/lib/sky/runtime.server";

export const Route = createFileRoute("/api/sky/frames/$frameId")({
  server: {
    handlers: {
      GET: ({ params, request }) =>
        runResponse(
          Effect.gen(function* () {
            const image = yield* readSkyObject(yield* getSkyPreview(params.frameId));
            if (!image.headers.get("Content-Type")?.startsWith("image/png")) {
              return yield* new SkyDataError({ message: "The observation image is invalid.", status: 502 });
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
