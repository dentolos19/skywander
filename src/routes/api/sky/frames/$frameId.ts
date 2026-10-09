import { createFileRoute } from "@tanstack/react-router";

import { getSkyPreview } from "#/lib/sky/catalog.server";
import { readSkyObject, SkyDataError, skyErrorResponse } from "#/lib/sky/manifest.server";

export const Route = createFileRoute("/api/sky/frames/$frameId")({
  server: {
    handlers: {
      GET: async ({ params }) => {
        try {
          const image = await readSkyObject(await getSkyPreview(params.frameId));
          if (!image.headers.get("Content-Type")?.startsWith("image/png")) {
            throw new SkyDataError("The observation image is invalid.", 502);
          }
          return new Response(image.body, {
            headers: {
              "Content-Type": "image/png",
              "Cache-Control": "no-cache",
              "X-Content-Type-Options": "nosniff",
            },
          });
        } catch (error) {
          return skyErrorResponse(error);
        }
      },
    },
  },
});
