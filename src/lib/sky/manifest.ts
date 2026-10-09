import { createServerFn } from "@tanstack/react-start";

import { getSkyGroups, getSkyManifest, getSkyObservations, resolveGroup } from "./catalog.server";
import { SkyDataError } from "./manifest.server";
import { parseSelection } from "./selection";

export const loadSkyManifest = createServerFn({ method: "GET" })
  .validator(parseSelection)
  .handler(async ({ data }) => {
    try {
      const groups = await getSkyGroups();
      const group = resolveGroup(groups, data);
      const page = await getSkyObservations(group);
      try {
        return { manifest: await getSkyManifest(data, groups), error: null, groups, group, page };
      } catch (error) {
        return {
          manifest: null,
          error: error instanceof SkyDataError ? error.message : "Observations are temporarily unavailable.",
          groups,
          group,
          page,
        };
      }
    } catch (error) {
      return {
        manifest: null,
        error: error instanceof SkyDataError ? error.message : "Observations are temporarily unavailable.",
        groups: [],
        group: null,
        page: { observations: [], nextCursor: null },
      };
    }
  });
