import server from "@tanstack/react-start/server-entry";

import { refreshIndex } from "./lib/atlas/worker";
import { secureResponse } from "./lib/http.server";

export default {
  ...server,
  fetch: async (...args: Parameters<typeof server.fetch>) => secureResponse(await server.fetch(...args)),
  scheduled: async () => refreshIndex(),
};
export { Worker } from "./lib/atlas/worker";
