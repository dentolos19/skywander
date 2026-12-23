import { waitUntil } from "cloudflare:workers";
import { Effect, Layer, ManagedRuntime } from "effect";

import { Database } from "#/lib/database/database.server";
import { toResponse } from "#/lib/http.server";

import { DataError } from "../errors";
import { AtlasStorage } from "./manifest.server";

export const atlasRuntime = ManagedRuntime.make(Layer.mergeAll(Database.layer, AtlasStorage.layer));

export function runResponse(effect: Effect.Effect<Response, DataError, Database | AtlasStorage>, signal?: AbortSignal) {
  return atlasRuntime.runPromise(toResponse(effect), { signal });
}

// Cloudflare may cancel a request once its client disconnects, which would leave a saved request without a worker and
// the request lease held until it expires. A change therefore always runs to its end.
export function runMutation(effect: Effect.Effect<Response, DataError, Database | AtlasStorage>) {
  const response = runResponse(effect);
  waitUntil(response);
  return response;
}
