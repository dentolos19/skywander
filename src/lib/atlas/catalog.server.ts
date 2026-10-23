import { sql } from "drizzle-orm";
import { Effect, Schema } from "effect";

import { Database, query } from "#/lib/database/database.server";
import { Timestamp, type Manifest } from "#/lib/manifest";

import { AtlasDataError } from "./errors";
import { parseAtlasManifest } from "./manifest.server";
import { Uuid } from "./selection";
import { KnownObjects, MAX_TRACK_FRAMES, Track, TrackSummary, type TrackFrame, type TrackSelection } from "./track";
import { AtlasGroup, AtlasMetadata, type AtlasPage, type AtlasSelection } from "./types";

const CatalogRow = Schema.Struct({
  id: Uuid,
  observedAt: Timestamp,
  processingVersion: Schema.String,
  sourceId: Schema.String,
  sourceUrl: Schema.String,
  metadata: AtlasMetadata,
  previewKey: Schema.String,
  grid: Schema.String,
});
type CatalogRow = typeof CatalogRow.Type;

const observationColumns = sql`id, to_char(observed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "observedAt", processing_version as "processingVersion", source_id as "sourceId", source_url as "sourceUrl", metadata, preview_key as "previewKey", grid_id as grid`;

export const getAtlasGroups = Effect.fn("getAtlasGroups")(function* (): Effect.fn.Return<
  AtlasGroup[],
  AtlasDataError,
  Database
> {
  const rows = yield* query(
    sql`
    WITH preferred AS (
      SELECT DISTINCT ON (region_id, freq, grid_id, source_id) * FROM atlas_observations WHERE status = 'published'
      ORDER BY region_id, freq, grid_id, source_id, processing_order DESC, created_at DESC, id DESC
    )
    SELECT region_id as region, freq, grid_id as grid, min(metadata->'region'->>'name') as name,
           count(DISTINCT observed_at)::int as count, min((metadata->'region'->>'order')::int) as "order"
    FROM preferred GROUP BY region_id, freq, grid_id
    ORDER BY "order", region_id, min(COALESCE((metadata->'processing'->>'wavelength_order')::int, 0)),
             freq, max(created_at) DESC, grid_id
  `,
    AtlasGroup,
  );
  return Array.from(rows);
});

export const resolveGroup = Effect.fn("resolveGroup")(function* (groups: AtlasGroup[], selection: AtlasSelection) {
  const matching = groups.filter(
    (group) =>
      (!selection.region || group.region === selection.region) &&
      (!selection.freq || group.freq === selection.freq) &&
      (!selection.grid || group.grid === selection.grid),
  );
  const group = matching.find((entry) => entry.count >= 2) || matching[0];
  if (!group)
    return yield* new AtlasDataError({
      message: "No observations have been published for this region and wavelength.",
      status: 404,
    });
  return group;
});

export const getAtlasObservations = Effect.fn("getAtlasObservations")(function* (
  group: AtlasGroup,
  cursor?: string,
): Effect.fn.Return<AtlasPage, AtlasDataError, Database> {
  if (cursor)
    yield* Schema.decodeUnknownEffect(Uuid)(cursor).pipe(
      Effect.mapError(() => new AtlasDataError({ message: "Invalid observation cursor.", status: 400 })),
    );
  let after = sql``;
  if (cursor) {
    const [row] = yield* query(
      sql`
      SELECT to_char(observed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as observed_at FROM atlas_observations WHERE id = ${cursor}::uuid AND region_id = ${group.region}
      AND freq = ${group.freq} AND grid_id = ${group.grid} AND status = 'published'
    `,
      Schema.Struct({ observed_at: Schema.String }),
    );
    if (!row) return yield* new AtlasDataError({ message: "Observation cursor was not found.", status: 400 });
    after = sql`WHERE (observed_at, id) < (${row.observed_at}::timestamptz, ${cursor}::uuid)`;
  }
  const rows = yield* query(
    sql`
    WITH preferred AS (
      SELECT DISTINCT ON (source_id) * FROM atlas_observations WHERE status = 'published'
      AND region_id = ${group.region} AND freq = ${group.freq} AND grid_id = ${group.grid}
      ORDER BY source_id, processing_order DESC, created_at DESC, id DESC
    )
    SELECT ${observationColumns} FROM preferred ${after} ORDER BY observed_at DESC, id DESC LIMIT 51
  `,
    CatalogRow,
  );
  const page = Array.from(rows).slice(0, 50);
  return {
    observations: page.map((row) => ({
      id: row.id,
      observedAt: row.observedAt,
      processingVersion: row.processingVersion,
      wavelengthUm: row.metadata.wavelength_um,
    })),
    nextCursor: rows.length > 50 ? page[49].id : null,
  };
});

export const getAtlasManifest = Effect.fn("getAtlasManifest")(function* (
  selection: AtlasSelection = {},
  suppliedGroups?: AtlasGroup[],
): Effect.fn.Return<Manifest, AtlasDataError, Database> {
  const group = yield* resolveGroup(suppliedGroups || (yield* getAtlasGroups()), selection);
  if (group.count < 2)
    return yield* new AtlasDataError({
      message: "This group needs two accepted observation times before comparison is available.",
      status: 404,
    });
  let rows: CatalogRow[];
  if (selection.frameA && selection.frameB) {
    rows = Array.from(
      yield* query(
        sql`
      SELECT ${observationColumns} FROM atlas_observations WHERE status = 'published' AND region_id = ${group.region}
      AND freq = ${group.freq} AND grid_id = ${group.grid} AND id IN (${selection.frameA}::uuid, ${selection.frameB}::uuid)
      ORDER BY observed_at, id
    `,
        CatalogRow,
      ),
    );
  } else {
    rows = Array.from(
      yield* query(
        sql`
      WITH preferred AS (
        SELECT DISTINCT ON (source_id) * FROM atlas_observations WHERE status = 'published' AND region_id = ${group.region}
        AND freq = ${group.freq} AND grid_id = ${group.grid}
        ORDER BY source_id, processing_order DESC, created_at DESC, id DESC
      ), dated AS (SELECT DISTINCT ON (observed_at) * FROM preferred ORDER BY observed_at DESC, processing_order DESC, id DESC)
      SELECT ${observationColumns} FROM dated ORDER BY observed_at DESC LIMIT 2
    `,
        CatalogRow,
      ),
    );
    rows.reverse();
  }
  if (rows.length !== 2 || rows[0].observedAt === rows[1].observedAt || rows[0].sourceId === rows[1].sourceId) {
    return yield* new AtlasDataError({
      message: "Choose two accepted observations from different times in the same group.",
      status: 400,
    });
  }
  const [a, b] = rows.map((row) => row.metadata);
  if (
    JSON.stringify(a.image) !== JSON.stringify(b.image) ||
    JSON.stringify(a.display_scale) !== JSON.stringify(b.display_scale) ||
    a.quality.reference_id !== b.quality.reference_id
  )
    return yield* new AtlasDataError({
      message: "These observations have incompatible image calibration.",
      status: 400,
    });
  const offset = Math.hypot(
    ...a.quality.registration_shift_pixels.map((value, index) => value - b.quality.registration_shift_pixels[index]),
  );
  if (!Number.isFinite(offset) || offset > 0.5)
    return yield* new AtlasDataError({
      message: "These observations exceed the comparison alignment tolerance.",
      status: 400,
    });
  const warnings = [...new Set(rows.flatMap((row) => row.metadata.warnings))];
  if (rows[0].processingVersion !== rows[1].processingVersion)
    warnings.push("The observations use different QR3 processing revisions.");
  const manifest = yield* parseAtlasManifest({
    version: "1",
    region: a.region,
    image: a.image,
    frames: rows.map((row) => ({
      id: row.id,
      obs_date: row.observedAt,
      wavelength_um: row.metadata.wavelength_um,
      bandwidth_um: row.metadata.bandwidth_um,
      release_version: row.processingVersion,
      source_url: row.sourceUrl,
      preview_url: `/api/sky/frames/${row.id}`,
      quality_flags: row.metadata.warnings,
      ra_range: row.metadata.ra_range,
      dec_range: row.metadata.dec_range,
    })),
    comparison: {
      status: "valid",
      suitable: true,
      wcs_overlap_ok: true,
      candidates: [],
      warnings,
      registration_offset_arcsec: offset * Math.abs(a.image.cdelt[1]) * 3600,
      rejection_reason: null,
    },
  });
  return manifest;
});

export const getAtlasPreview = Effect.fn("getAtlasPreview")(function* (id: string) {
  yield* Schema.decodeUnknownEffect(Uuid)(id).pipe(
    Effect.mapError(() => new AtlasDataError({ message: "This observation was not found.", status: 404 })),
  );
  const [row] = yield* query(
    sql`SELECT preview_key FROM atlas_observations WHERE id = ${id}::uuid AND status = 'published'`,
    Schema.Struct({ preview_key: Schema.String }),
  );
  if (!row || !row.preview_key.startsWith(`sky/`) || row.preview_key.split("/").includes(".."))
    return yield* new AtlasDataError({ message: "This observation was not found.", status: 404 });
  return row.preview_key;
});

const TrackRow = Schema.Struct({
  ...CatalogRow.fields,
  metadata: Schema.StructWithRest(
    Schema.Struct({
      ...AtlasMetadata.schema.fields,
      quality: Schema.StructWithRest(
        Schema.Struct({
          ...AtlasMetadata.schema.fields.quality.schema.fields,
          valid_fraction: Schema.Finite,
          registration_offset_pixels: Schema.optional(Schema.Finite),
        }),
        [Schema.Record(Schema.String, Schema.Unknown)],
      ),
      known_objects: KnownObjects,
    }),
    [Schema.Record(Schema.String, Schema.Unknown)],
  ),
});
type TrackRow = typeof TrackRow.Type;

// Only moving-object frames carry JPL predictions, so they identify track groups.
export const getAtlasTracks = Effect.fn("getAtlasTracks")(function* (): Effect.fn.Return<
  TrackSummary[],
  AtlasDataError,
  Database
> {
  const rows = yield* query(
    sql`
    WITH preferred AS (
      SELECT DISTINCT ON (region_id, freq, grid_id, source_id) * FROM atlas_observations
      WHERE status = 'published' AND metadata->'known_objects' IS NOT NULL
      ORDER BY region_id, freq, grid_id, source_id, processing_order DESC, created_at DESC, id DESC
    )
    SELECT region_id as region, freq, grid_id as grid, min(metadata->'region'->>'name') as name, count(*)::int as count,
           to_char(min(observed_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as first_observed_at,
           to_char(max(observed_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as last_observed_at,
           min((metadata->'region'->>'ra')::float8) as ra, min((metadata->'region'->>'dec')::float8) as dec,
           min((metadata->'region'->>'size_deg')::float8) as size_deg
    FROM preferred GROUP BY region_id, freq, grid_id
    ORDER BY min((metadata->'region'->>'order')::int), region_id,
             min(COALESCE((metadata->'processing'->>'wavelength_order')::int, 0)), freq, max(created_at) DESC, grid_id
  `,
    TrackSummary,
  );
  return Array.from(rows);
});

const calibration = (row: TrackRow) =>
  JSON.stringify([row.metadata.image, row.metadata.display_scale, row.metadata.quality.reference_id]);

export const getAtlasTrack = Effect.fn("getAtlasTrack")(function* (
  selection: TrackSelection = {},
  suppliedTracks?: TrackSummary[],
): Effect.fn.Return<Track, AtlasDataError, Database> {
  const summary = (suppliedTracks || (yield* getAtlasTracks())).find(
    (entry) =>
      (!selection.region || entry.region === selection.region) &&
      (!selection.freq || entry.freq === selection.freq) &&
      (!selection.grid || entry.grid === selection.grid),
  );
  if (!summary)
    return yield* new AtlasDataError({
      message: "No moving-object frames have been published for this region and wavelength.",
      status: 404,
    });
  const rows = Array.from(
    yield* query(
      sql`
      WITH preferred AS (
        SELECT DISTINCT ON (source_id) * FROM atlas_observations WHERE status = 'published'
        AND region_id = ${summary.region} AND freq = ${summary.freq} AND grid_id = ${summary.grid}
        AND metadata->'known_objects' IS NOT NULL
        ORDER BY source_id, processing_order DESC, created_at DESC, id DESC
      )
      SELECT ${observationColumns} FROM preferred ORDER BY observed_at, id LIMIT ${MAX_TRACK_FRAMES + 1}
    `,
      TrackRow,
    ),
  );
  if (!rows.length)
    return yield* new AtlasDataError({
      message: "No moving-object frames have been published for this region and wavelength.",
      status: 404,
    });
  const warnings: string[] = [];
  if (rows.length > MAX_TRACK_FRAMES) {
    rows.length = MAX_TRACK_FRAMES;
    warnings.push(`Showing the first ${MAX_TRACK_FRAMES} frames of this region.`);
  }
  // Frames share one grid, brightness scale, and registration anchor; keep the majority if a revision differs.
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(calibration(row), (counts.get(calibration(row)) ?? 0) + 1);
  const shared = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const frames = rows.filter((row) => calibration(row) === shared);
  if (frames.length < rows.length)
    warnings.push(`${rows.length - frames.length} frames use a different calibration and are hidden.`);
  const [anchor] = frames;
  return yield* Schema.decodeUnknownEffect(Track)({
    version: "1",
    region: anchor.metadata.region,
    freq: summary.freq,
    grid: summary.grid,
    image: anchor.metadata.image,
    display_scale: anchor.metadata.display_scale,
    source: anchor.metadata.known_objects.source,
    vmag_limit: anchor.metadata.known_objects.vmag_limit,
    frames: frames.map((row): TrackFrame => ({
      id: row.id,
      source_id: row.sourceId,
      obs_date: row.observedAt,
      predicted_at: row.metadata.known_objects.predicted_at,
      observer: row.metadata.known_objects.observer,
      wavelength_um: row.metadata.wavelength_um,
      bandwidth_um: row.metadata.bandwidth_um,
      release_version: row.processingVersion,
      preview_url: `/api/sky/frames/${row.id}`,
      source_url: row.sourceUrl,
      valid_fraction: row.metadata.quality.valid_fraction,
      registration_offset_pixels: row.metadata.quality.registration_offset_pixels ?? null,
      quality_flags: row.metadata.warnings,
      known_objects: row.metadata.known_objects.objects,
    })),
    warnings,
  }).pipe(Effect.mapError(() => new AtlasDataError({ message: "The moving-object catalog is invalid.", status: 502 })));
});
