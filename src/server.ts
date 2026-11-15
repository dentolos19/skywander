import server from "@tanstack/react-start/server-entry";

import { refreshIndex } from "./lib/atlas/worker";

export default { ...server, scheduled: async () => refreshIndex() };
export { Worker } from "./lib/atlas/worker";
