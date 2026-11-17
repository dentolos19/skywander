import { Effect, Layer, ManagedRuntime } from "effect";

import { Database } from "#/lib/database/database.server";
import { toResponse } from "#/lib/http.server";

import { DataError } from "../errors";
import { AtlasStorage } from "./manifest.server";

export const atlasRuntime = ManagedRuntime.make(Layer.mergeAll(Database.layer, AtlasStorage.layer));

export function runResponse(effect: Effect.Effect<Response, DataError, Database | AtlasStorage>, signal?: AbortSignal) {
  return atlasRuntime.runPromise(toResponse(effect), { signal });
}
