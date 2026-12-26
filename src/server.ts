import server from "@tanstack/react-start/server-entry";

import { refreshIndex } from "./lib/atlas/backend.server";
import { secureResponse } from "./lib/http.server";

export default {
  ...server,
  fetch: async (...args: Parameters<typeof server.fetch>) => secureResponse(await server.fetch(...args)),
  scheduled: async () => refreshIndex(),
};
export { ContainerProxy } from "@cloudflare/containers";
export { Backend, DataBridge, Observatory } from "./lib/atlas/backend.server";
