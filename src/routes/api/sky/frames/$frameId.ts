import { createFileRoute } from "@tanstack/react-router";

import { getSkyManifest, readSkyObject, SkyDataError, skyErrorResponse } from "#/lib/sky/manifest.server";

export const Route = createFileRoute("/api/sky/frames/$frameId")({
  server: {
    handlers: {
      GET: async ({ params }) => {
        try {
          const manifest = await getSkyManifest();
          const frame = manifest.frames.find((entry) => entry.id === params.frameId);
          if (!frame) throw new SkyDataError("This observation was not found.", 404);
          const image = await readSkyObject(`spherex/${frame.id}/preview.png`);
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
