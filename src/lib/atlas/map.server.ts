import { sql } from "drizzle-orm";
import { DateTime, Effect, Schema } from "effect";

import { query } from "#/lib/database/database.server";
import { Timestamp } from "#/lib/manifest";

import { AtlasDataError } from "./errors";
import {
  Bookmark,
  BOOKMARKS,
  ComparisonMetadata,
  type MapCatalog,
  type MapComparison,
  type MapSnapshot,
  resourcePath,
  SnapshotMetadata,
  SnapshotSummary,
  WAVELENGTHS,
} from "./map";
import { Uuid } from "./selection";

const PairRow = Schema.Struct({
  id: Uuid,
  freq: Schema.String,
  object_prefix: Schema.String,
  metadata: Schema.StructWithRest(
    Schema.Struct({
      ...ComparisonMetadata.schema.fields,
      assets: Schema.mutable(Schema.Array(Schema.String)),
    }),
    [Schema.Record(Schema.String, Schema.Unknown)],
  ),
});
const CatalogRow = Schema.Struct({ ...PairRow.fields, atlas_version: Schema.String, created_at: Timestamp });
const SnapshotRow = Schema.Struct({
  id: Uuid,
  freq: Schema.String,
  object_prefix: Schema.String,
  metadata: Schema.Struct({ ...SnapshotMetadata.fields, assets: Schema.mutable(Schema.Array(Schema.String)) }),
});

export const getMapCatalog = Effect.fn("getMapCatalog")(function* () {
  const [bookmarks, pairs, snapshots] = yield* Effect.all(
    [
      query(sql`SELECT id,name,position FROM atlas_bookmarks ORDER BY display_order,id`, Bookmark),
      query(
        sql`
    SELECT DISTINCT ON (c.atlas_version,c.freq,a.week_start,b.week_start) c.*, to_char(c.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as created_at
    FROM atlas_comparisons c JOIN atlas_mosaics a ON a.id=c.mosaic_a JOIN atlas_mosaics b ON b.id=c.mosaic_b
    WHERE NOT EXISTS (
      SELECT 1 FROM atlas_mosaics middle WHERE middle.atlas_version=c.atlas_version AND middle.freq=c.freq
      AND middle.week_start>a.week_start AND middle.week_start<b.week_start
    )
    ORDER BY c.atlas_version,c.freq,a.week_start,b.week_start,c.created_at DESC,c.id DESC
    `,
        CatalogRow,
      ),
      query(
        sql`SELECT DISTINCT ON (s.freq,(s.cutoff_at AT TIME ZONE 'UTC')::date) s.id,s.freq,
            to_char(s.cutoff_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cutoff_at,
            (s.metadata->'coverage'->>'atlas_fraction')::float8 AS coverage
            FROM atlas_snapshots s WHERE coalesce((s.metadata->>'cell_product')::boolean,false)=false ORDER BY s.freq,(s.cutoff_at AT TIME ZONE 'UTC')::date,s.created_at DESC,s.id DESC`,
        SnapshotSummary,
      ),
    ],
    { concurrency: "unbounded" },
  );
  pairs.sort(
    (a, b) =>
      b.metadata.weeks[1].start.localeCompare(a.metadata.weeks[1].start) ||
      DateTime.toEpochMillis(DateTime.makeUnsafe(b.created_at)) -
        DateTime.toEpochMillis(DateTime.makeUnsafe(a.created_at)),
  );
  const neighboring = pairs.filter(
    (pair) =>
      !pairs.some(
        (other) =>
          other.atlas_version === pair.atlas_version &&
          other.freq === pair.freq &&
          other.metadata.weeks.some(
            (week) => week.start > pair.metadata.weeks[0].start && week.start < pair.metadata.weeks[1].start,
          ),
      ),
  );
  return {
    bookmarks: bookmarks.length ? bookmarks : BOOKMARKS,
    wavelengths: WAVELENGTHS,
    snapshots: snapshots.sort((a, b) => b.cutoff_at.localeCompare(a.cutoff_at)),
    comparisons: neighboring.map((row) => ({
      id: row.id,
      freq: row.freq,
      weeks: row.metadata.weeks.map(({ start, end, input_count }) => ({
        start,
        end,
        input_count,
      })) as MapCatalog["comparisons"][number]["weeks"],
      coverage: row.metadata.coverage.atlas_fraction,
    })),
  };
});

const snapshotRow = Effect.fn("snapshotRow")(function* (id: string) {
  yield* Schema.decodeUnknownEffect(Uuid)(id).pipe(
    Effect.mapError(() => new AtlasDataError({ message: "Invalid snapshot ID.", status: 400 })),
  );
  const [row] = yield* query(
    sql`SELECT id,freq,object_prefix,metadata FROM atlas_snapshots WHERE id=${id}::uuid`,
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
    sql`SELECT id,object_prefix,metadata->'assets' AS assets,coalesce(metadata->'asset_keys','{}'::jsonb) AS asset_keys FROM atlas_snapshots WHERE id=${id}::uuid`,
    Schema.Struct({
      id: Uuid,
      object_prefix: Schema.String,
      assets: Schema.Array(Schema.String),
      asset_keys: Schema.optional(Schema.Record(Schema.String, Schema.String)),
    }),
  );
  if (!row) return yield* new AtlasDataError({ message: "This atlas snapshot is not available.", status: 404 });
  if (
    !/^[a-f0-9]{24}\/snapshots\/[a-f0-9-]{36}$/.test(row.object_prefix) ||
    !row.object_prefix.endsWith(`/snapshots/${row.id}`)
  )
    return yield* new AtlasDataError({ message: "Invalid map assets.", status: 503 });
  if (!row.assets.includes(`a/${path}`)) {
    if (path.endsWith(".png") && path !== "Norder3/Allsky.png") return null;
    return yield* new AtlasDataError({ message: "Map resource was not published.", status: 404 });
  }
  const shared = row.asset_keys?.[`a/${path}`];
  if (shared) {
    const version = row.object_prefix.split("/")[0];
    if (!new RegExp(`^${version}/tiles/[a-f0-9]{64}\\.png$`).test(shared))
      return yield* new AtlasDataError({ message: "Invalid shared tile.", status: 503 });
    return shared;
  }
  return `${row.object_prefix}/a/${path}`;
});

export const getMapComparison = Effect.fn("getMapComparison")(function* (id: string) {
  const row = yield* comparisonRow(id);
  const { assets: _assets, ...metadata } = row.metadata;
  return {
    ...metadata,
    id: row.id,
    freq: row.freq,
    layers: [`/api/sky/hips/${id}/a`, `/api/sky/hips/${id}/b`],
  } satisfies MapComparison;
});

const comparisonRow = Effect.fn("comparisonRow")(function* (id: string) {
  yield* Schema.decodeUnknownEffect(Uuid)(id).pipe(
    Effect.mapError(() => new AtlasDataError({ message: "Invalid comparison ID.", status: 400 })),
  );
  const [row] = yield* query(
    sql`SELECT id,freq,object_prefix,metadata FROM atlas_comparisons WHERE id=${id}::uuid`,
    PairRow,
  );
  if (!row) return yield* new AtlasDataError({ message: "This weekly comparison is not available.", status: 404 });
  return row;
});

export const getMapResource = Effect.fn("getMapResource")(function* (id: string, layer: string, path: string) {
  if (!resourcePath(layer, path)) return yield* new AtlasDataError({ message: "Invalid map resource.", status: 404 });
  const row = yield* comparisonRow(id);
  if (
    !/^[a-f0-9]{24}\/comparisons\/[a-f0-9-]{36}$/.test(row.object_prefix) ||
    !row.object_prefix.endsWith(`/comparisons/${row.id}`)
  )
    return yield* new AtlasDataError({ message: "Invalid map assets.", status: 503 });
  if (!row.metadata.assets.includes(`${layer}/${path}`)) {
    if (path.endsWith(".png") && path !== "Norder3/Allsky.png") return null;
    return yield* new AtlasDataError({ message: "Map resource was not published.", status: 404 });
  }
  return `${row.object_prefix}/${layer}/${path}`;
});
