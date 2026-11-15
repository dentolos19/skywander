import { sql } from "drizzle-orm";
import { Effect, Option, Schema } from "effect";

import { query } from "#/lib/database/database.server";
import { DataError } from "#/lib/errors";

import { ExposureSequence } from "./exposures";
import { Uuid } from "./selection";

const Version = Schema.String.check(Schema.isPattern(/^[a-f0-9]{24}$/));

const exposureRow = Effect.fn("exposureRow")(function* (requestId: string, snapshot?: string, generation?: string) {
  const parsed = yield* Schema.decodeUnknownEffect(
    Schema.Struct({
      requestId: Uuid,
      snapshot: Schema.optionalKey(Uuid),
      generation: Schema.optionalKey(Uuid),
    }),
  )({ requestId, ...(snapshot ? { snapshot } : {}), ...(generation ? { generation } : {}) }).pipe(
    Effect.mapError(() => new DataError({ message: "Invalid exposure address.", status: 400 })),
  );
  if (parsed.snapshot && parsed.generation)
    return yield* new DataError({ message: "Choose a snapshot or generation, not both.", status: 400 });
  const selectedSnapshot = parsed.snapshot ?? null;
  const selectedGeneration = parsed.generation ?? null;
  const [row] = yield* query(
    sql`SELECT g.id AS generation, q.region_id AS region, s.atlas_version AS version, r.id AS run,
      r.summary->'exposures'->>'key' AS key,
      jsonb_build_object('generation',g.id) || coalesce(r.summary->'exposures','{"available":false}'::jsonb) AS metadata
      FROM atlas_region_requests q JOIN atlas_region_generations g ON g.request_id=q.id
      LEFT JOIN atlas_candidate_runs r ON r.generation_id=g.id AND r.request_id=q.id AND r.product_id IS NULL
      LEFT JOIN LATERAL (SELECT atlas_version FROM atlas_snapshots s WHERE g.snapshot_ids ? s.id::text LIMIT 1) s ON true
      WHERE q.id=${parsed.requestId}::uuid AND (
        (${selectedGeneration}::text IS NOT NULL AND g.id=${selectedGeneration}::uuid)
        OR (${selectedSnapshot}::text IS NOT NULL AND g.snapshot_ids ? lower(${selectedSnapshot}::text))
        OR (${selectedGeneration}::text IS NULL AND ${selectedSnapshot}::text IS NULL AND g.id=q.published_generation_id))
      ORDER BY (g.id=q.published_generation_id) DESC, g.created_at DESC, g.id DESC LIMIT 1`,
    Schema.Struct({
      generation: Uuid,
      region: Uuid,
      version: Schema.NullOr(Version),
      run: Schema.NullOr(Uuid),
      key: Schema.NullOr(Schema.String),
      metadata: Schema.Unknown,
    }),
  );
  if (!row) return yield* new DataError({ message: "This region generation is unavailable.", status: 404 });
  const metadata = Option.getOrElse(Schema.decodeUnknownOption(ExposureSequence)(row.metadata), () => ({
    available: false as const,
    generation: row.generation,
  }));
  const validKey =
    metadata.available &&
    row.run &&
    row.version &&
    row.key === `regions/${row.region}/${row.version}/exposures/${row.run}-${metadata.frames_total}.png`;
  if (!validKey || !metadata.available || metadata.generation !== row.generation)
    return { metadata: { available: false as const, generation: row.generation }, key: null };
  return { metadata, key: row.key };
});

export const getRegionExposures = Effect.fn("getRegionExposures")(function* (
  requestId: string,
  snapshot?: string,
  generation?: string,
) {
  return (yield* exposureRow(requestId, snapshot, generation)).metadata;
});

export const getExposureImage = Effect.fn("getExposureImage")(function* (requestId: string, generation: string) {
  yield* Schema.decodeUnknownEffect(Uuid)(generation).pipe(
    Effect.mapError(() => new DataError({ message: "Invalid exposure address.", status: 400 })),
  );
  const result = yield* exposureRow(requestId, undefined, generation);
  if (!result.key) return yield* new DataError({ message: "Exposure images are unavailable.", status: 404 });
  return result.key;
});
