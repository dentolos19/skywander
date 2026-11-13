import { sql } from "drizzle-orm";
import { Effect, Schema } from "effect";

import { query } from "#/lib/database/database.server";

import { AtlasDataError } from "./errors";
import { type MapSnapshot, resourcePath, SnapshotMetadata, SnapshotSummary } from "./map";
import { Uuid } from "./selection";

const SnapshotRow = Schema.Struct({
  id: Uuid,
  freq: Schema.String,
  object_prefix: Schema.String,
  metadata: Schema.Struct({ ...SnapshotMetadata.fields, assets: Schema.mutable(Schema.Array(Schema.String)) }),
});

const visibleSnapshot = sql`EXISTS (
  SELECT 1 FROM atlas_region_generations g
  WHERE g.request_id::text=s.metadata->>'region_request_id' AND g.snapshot_ids ? s.id::text
)`;

export const getMapCatalog = Effect.fn("getMapCatalog")(function* (requestId?: string, snapshotId?: string) {
  if (!requestId) return yield* new AtlasDataError({ message: "A region request is required.", status: 400 });
  yield* Schema.decodeUnknownEffect(Uuid)(requestId).pipe(
    Effect.mapError(() => new AtlasDataError({ message: "Invalid region request ID.", status: 400 })),
  );
  const [exists] = yield* query(
    sql`SELECT id FROM atlas_region_requests WHERE id=${requestId}::uuid`,
    Schema.Struct({ id: Uuid }),
  );
  if (!exists) return yield* new AtlasDataError({ message: "This region request is not available.", status: 404 });
  let generationId: string | null = null;
  if (snapshotId) {
    yield* Schema.decodeUnknownEffect(Uuid)(snapshotId).pipe(
      Effect.mapError(() => new AtlasDataError({ message: "Invalid snapshot ID.", status: 400 })),
    );
    const [member] = yield* query(
      sql`SELECT g.id FROM atlas_region_generations g JOIN atlas_region_requests r ON r.id=g.request_id
      WHERE g.request_id=${requestId}::uuid AND g.snapshot_ids ? lower(${snapshotId}::text)
      ORDER BY (g.id=r.published_generation_id) DESC, g.created_at DESC, g.id DESC LIMIT 1`,
      Schema.Struct({ id: Uuid }),
    );
    if (!member)
      return yield* new AtlasDataError({ message: "This snapshot does not belong to the region.", status: 404 });
    generationId = member.id;
  }
  const snapshots = yield* query(
    sql`SELECT s.id,s.freq,to_char(s.cutoff_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cutoff_at,
      (s.metadata->'coverage'->>'atlas_fraction')::float8 AS coverage FROM atlas_snapshots s
      WHERE EXISTS (SELECT 1 FROM atlas_region_requests r JOIN atlas_region_generations g
        ON g.id=coalesce(${generationId}::uuid,r.published_generation_id)
        WHERE r.id=${requestId}::uuid AND g.request_id=r.id AND g.snapshot_ids ? s.id::text)`,
    SnapshotSummary,
  );
  return { snapshots: snapshots.sort((a, b) => b.cutoff_at.localeCompare(a.cutoff_at)) };
});

const snapshotRow = Effect.fn("snapshotRow")(function* (id: string) {
  yield* Schema.decodeUnknownEffect(Uuid)(id).pipe(
    Effect.mapError(() => new AtlasDataError({ message: "Invalid snapshot ID.", status: 400 })),
  );
  const [row] = yield* query(
    sql`SELECT s.id,s.freq,s.object_prefix,s.metadata FROM atlas_snapshots s WHERE s.id=${id}::uuid AND ${visibleSnapshot}`,
    SnapshotRow,
  );
  if (!row) return yield* new AtlasDataError({ message: "This atlas snapshot is not available.", status: 404 });
  return row;
});

export const getMapSnapshot = Effect.fn("getMapSnapshot")(function* (id: string) {
  const row = yield* snapshotRow(id);
  const { assets: _assets, ...metadata } = row.metadata;
  return {
    ...metadata,
    id: row.id,
    freq: row.freq,
    layer: `/api/sky/tiles/${metadata.cell_snapshots?.[0] ?? id}`,
    layers: metadata.cell_snapshots?.map((cell) => `/api/sky/tiles/${cell}`),
  } satisfies MapSnapshot;
});

export const getSnapshotResource = Effect.fn("getSnapshotResource")(function* (id: string, path: string) {
  if (!resourcePath("a", path)) return yield* new AtlasDataError({ message: "Invalid map resource.", status: 404 });
  yield* Schema.decodeUnknownEffect(Uuid)(id).pipe(
    Effect.mapError(() => new AtlasDataError({ message: "Invalid snapshot ID.", status: 400 })),
  );
  const [row] = yield* query(
    sql`SELECT s.id,s.object_prefix,s.metadata->'assets' AS assets,coalesce(s.metadata->'asset_keys','{}'::jsonb) AS asset_keys,
      (SELECT r.region_id FROM atlas_region_requests r WHERE r.id::text=s.metadata->>'region_request_id') AS region_id
      FROM atlas_snapshots s WHERE s.id=${id}::uuid AND ${visibleSnapshot}`,
    Schema.Struct({
      id: Uuid,
      object_prefix: Schema.String,
      region_id: Uuid,
      assets: Schema.Array(Schema.String),
      asset_keys: Schema.optional(Schema.Record(Schema.String, Schema.String)),
    }),
  );
  if (!row) return yield* new AtlasDataError({ message: "This atlas snapshot is not available.", status: 404 });
  if (
    !/^(?:regions\/[a-f0-9-]{36}\/)?[a-f0-9]{24}\/snapshots\/[a-f0-9-]{36}$/.test(row.object_prefix) ||
    (row.object_prefix.startsWith("regions/") && !row.object_prefix.startsWith(`regions/${row.region_id}/`)) ||
    !row.object_prefix.endsWith(`/snapshots/${row.id}`)
  )
    return yield* new AtlasDataError({ message: "Invalid map assets.", status: 503 });
  if (!row.assets.includes(`a/${path}`)) {
    if (path.endsWith(".png") && path !== "Norder3/Allsky.png") return null;
    return yield* new AtlasDataError({ message: "Map resource was not published.", status: 404 });
  }
  const shared = row.asset_keys?.[`a/${path}`];
  if (shared) {
    const prefix = row.object_prefix.slice(0, -`/snapshots/${row.id}`.length);
    if (!new RegExp(`^${prefix}/tiles/[a-f0-9]{64}\\.png$`).test(shared))
      return yield* new AtlasDataError({ message: "Invalid shared tile.", status: 503 });
    return shared;
  }
  return `${row.object_prefix}/a/${path}`;
});
