import { createServerFn } from "@tanstack/react-start";
import { Effect } from "effect";

import type { Manifest } from "#/lib/manifest";

import { getAtlasGroups, getAtlasManifest, getAtlasObservations, resolveGroup } from "./catalog.server";
import { atlasRuntime } from "./runtime.server";
import { parseSelection } from "./selection";
import type { AtlasGroup, AtlasPage } from "./types";

type ManifestResult = {
  manifest: Manifest | null;
  error: string | null;
  groups: AtlasGroup[];
  group: AtlasGroup | null;
  page: AtlasPage;
};
const unavailable = (error: string): ManifestResult => ({
  manifest: null,
  error,
  groups: [],
  group: null,
  page: { observations: [], nextCursor: null },
});

export const loadAtlasManifest = createServerFn({ method: "GET" })
  .validator(parseSelection)
  .handler(({ data }) =>
    atlasRuntime.runPromise(
      Effect.gen(function* () {
        const groups = yield* getAtlasGroups();
        const group = yield* resolveGroup(groups, data);
        const page = yield* getAtlasObservations(group);
        return yield* getAtlasManifest(data, groups).pipe(
          Effect.map((manifest): ManifestResult => ({ manifest, error: null, groups, group, page })),
          Effect.catchTag("AtlasDataError", (error) =>
            Effect.succeed({ manifest: null, error: error.message, groups, group, page }),
          ),
        );
      }).pipe(
        Effect.catchTag("AtlasDataError", (error) => Effect.succeed(unavailable(error.message))),
        Effect.catchCause(() =>
          Effect.logError("Atlas manifest request failed.").pipe(
            Effect.as(unavailable("Observations are temporarily unavailable.")),
          ),
        ),
      ),
    ),
  );
