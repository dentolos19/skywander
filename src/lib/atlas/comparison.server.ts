import { sql } from "drizzle-orm";
import { Effect, Schema } from "effect";

import { type Database, query } from "#/lib/database/database.server";
import { contains } from "#/lib/database/sqlite";
import { DataError } from "#/lib/errors";

import { type ComparisonCatalog, ComparisonSnapshot } from "./comparison";
import { Uuid } from "./selection";

const LIMIT = 100;

export const getComparisons = Effect.fn("getComparisons")(function* (
  requestId: string,
  snapshotId: string | null,
  requestedSnapshot: string | null = null,
): Effect.fn.Return<ComparisonCatalog, DataError, Database> {
  yield* Schema.decodeUnknownEffect(
    Schema.Struct({ requestId: Uuid, snapshotId: Uuid, requestedSnapshot: Schema.NullOr(Uuid) }),
  )({
    requestId,
    snapshotId,
    requestedSnapshot,
  }).pipe(Effect.mapError(() => new DataError({ message: "Invalid comparison address.", status: 400 })));

  const [source] = yield* query(
    sql`SELECT s.id FROM atlas_region_requests r
      JOIN atlas_region_generations g ON g.request_id=r.id
      JOIN atlas_snapshots s ON ${contains(sql`g.snapshot_ids`, sql`s.id`)}
      WHERE r.id=lower(${requestId}) AND s.id=lower(${snapshotId})
        AND s.metadata->>'region_request_id'=r.id
      LIMIT 1`,
    Schema.Struct({ id: Uuid }),
  );
  if (!source) return yield* new DataError({ message: "This snapshot does not belong to the region.", status: 404 });

  const comparisonQuery = (requested: string | null) => sql`WITH selected AS (
      SELECT r.id,r.region_id,r.parameters,s.freq,s.metadata FROM atlas_region_requests r
      JOIN atlas_region_generations g ON g.request_id=r.id
      JOIN atlas_snapshots s ON ${contains(sql`g.snapshot_ids`, sql`s.id`)}
      WHERE r.id=lower(${requestId}) AND s.id=lower(${snapshotId})
        AND s.metadata->>'region_request_id'=r.id
      ORDER BY (g.id=r.published_generation_id) DESC,g.created_at DESC,g.id DESC LIMIT 1
    )
    SELECT s.id,s.freq,r.id AS request_id,s.cutoff_at,s.metadata->>'$.coverage.atlas_fraction' AS coverage,
      r.parameters->>'start_date' AS start_date,r.parameters->>'end_date' AS end_date,
      r.parameters->>'collection' AS collection
    FROM selected b JOIN atlas_region_requests r ON r.region_id=b.region_id AND r.id<>b.id
    JOIN atlas_region_generations g ON g.request_id=r.id
      ${requested ? sql`` : sql`AND g.id=r.published_generation_id`}
    JOIN json_each(g.snapshot_ids) member
    JOIN atlas_snapshots s ON s.id=member.value AND s.metadata->>'region_request_id'=r.id
    WHERE b.parameters->>'processing_version'<>''
      ${requested ? sql`AND s.id=lower(${requested})` : sql``}
      AND r.parameters->>'processing_version'=b.parameters->>'processing_version'
      AND b.parameters->>'collection'<>'' AND r.parameters->>'collection'=b.parameters->>'collection'
      AND r.parameters->'ra'=b.parameters->'ra' AND r.parameters->'dec'=b.parameters->'dec'
      AND r.parameters->'size_deg'=b.parameters->'size_deg'
      AND r.parameters->'pixel_scale_arcsec'=b.parameters->'pixel_scale_arcsec'
      AND b.parameters->>'freq'=b.freq AND r.parameters->>'freq'=b.freq AND s.freq=b.freq
      AND json_type(b.metadata,'$.wavelength_limits_um')='array'
      AND json_type(b.metadata,'$.wavelength_limits_um[0]') IN ('integer','real')
      AND json_type(b.metadata,'$.wavelength_limits_um[1]') IN ('integer','real')
      AND json_type(b.metadata,'$.wavelength_limits_um[2]') IS NULL
      AND s.metadata->'wavelength_limits_um'=b.metadata->'wavelength_limits_um'
      AND s.metadata->'brightness_scale'=b.metadata->'brightness_scale'
    ORDER BY s.cutoff_at DESC,s.id,r.id LIMIT ${requested ? 1 : LIMIT + 1}`;
  const rows = yield* query(comparisonQuery(null), ComparisonSnapshot);
  let requested: ComparisonCatalog["requested"] = null;
  if (requestedSnapshot) {
    requested = rows.find((row) => row.id.toLowerCase() === requestedSnapshot.toLowerCase()) ?? null;
    if (!requested) {
      const matches = yield* query(comparisonQuery(requestedSnapshot), ComparisonSnapshot);
      requested = matches[0] ?? null;
    }
  }
  return { snapshots: rows.slice(0, LIMIT), truncated: rows.length > LIMIT, requested };
});
