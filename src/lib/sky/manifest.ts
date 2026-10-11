import { createServerFn } from "@tanstack/react-start";
import { Effect } from "effect";

import type { Manifest } from "#/lib/manifest";

import { getSkyGroups, getSkyManifest, getSkyObservations, resolveGroup } from "./catalog.server";
import { skyRuntime } from "./runtime.server";
import { parseSelection } from "./selection";
import type { SkyGroup, SkyPage } from "./types";

type ManifestResult = {
  manifest: Manifest | null;
  error: string | null;
  groups: SkyGroup[];
  group: SkyGroup | null;
  page: SkyPage;
};
const unavailable = (error: string): ManifestResult => ({
  manifest: null,
  error,
  groups: [],
  group: null,
  page: { observations: [], nextCursor: null },
});

export const loadSkyManifest = createServerFn({ method: "GET" })
  .validator(parseSelection)
  .handler(({ data }) =>
    skyRuntime.runPromise(
      Effect.gen(function* () {
        const groups = yield* getSkyGroups();
        const group = yield* resolveGroup(groups, data);
        const page = yield* getSkyObservations(group);
        return yield* getSkyManifest(data, groups).pipe(
          Effect.map((manifest): ManifestResult => ({ manifest, error: null, groups, group, page })),
          Effect.catchTag("SkyDataError", (error) =>
            Effect.succeed({ manifest: null, error: error.message, groups, group, page }),
          ),
        );
      }).pipe(
        Effect.catchTag("SkyDataError", (error) => Effect.succeed(unavailable(error.message))),
        Effect.catchCause(() =>
          Effect.logError("Sky manifest request failed.").pipe(
            Effect.as(unavailable("Observations are temporarily unavailable.")),
          ),
        ),
      ),
    ),
  );
