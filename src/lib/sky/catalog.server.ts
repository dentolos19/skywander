import { sql, type SQL } from "drizzle-orm";

import { getDatabase } from "#/lib/database/database.server";
import type { Manifest } from "#/lib/manifest";

import { parseSkyManifest, SkyDataError } from "./manifest.server";
import { UUID_PATTERN } from "./selection";
import type { SkyGroup, SkyMetadata, SkyPage, SkySelection } from "./types";

type CatalogRow = {
  id: string;
  observedAt: string;
  processingVersion: string;
  sourceId: string;
  sourceUrl: string;
  metadata: SkyMetadata;
  previewKey: string;
  grid: string;
};

// Worker sockets belong to one request and must close before its context ends.
export async function query<T extends Record<string, unknown>>(statement: SQL): Promise<T[]> {
  const database = getDatabase();
  try {
    return Array.from(await database.execute<T>(statement)) as T[];
  } finally {
    await database.$client.end({ timeout: 5 });
  }
}

const observationColumns = sql`id, to_char(observed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "observedAt", processing_version as "processingVersion", source_id as "sourceId", source_url as "sourceUrl", metadata, preview_key as "previewKey", grid_id as grid`;

export async function getSkyGroups(): Promise<SkyGroup[]> {
  const rows = await query<SkyGroup>(sql`
    WITH preferred AS (
      SELECT DISTINCT ON (region_id, freq, grid_id, source_id) * FROM sky WHERE status = 'published'
      ORDER BY region_id, freq, grid_id, source_id, processing_order DESC, created_at DESC, id DESC
    )
    SELECT region_id as region, freq, grid_id as grid, min(metadata->'region'->>'name') as name,
           count(DISTINCT observed_at)::int as count, min((metadata->'region'->>'order')::int) as "order"
    FROM preferred GROUP BY region_id, freq, grid_id
    ORDER BY "order", region_id, min(COALESCE((metadata->'processing'->>'wavelength_order')::int, 0)),
             freq, max(created_at) DESC, grid_id
  `);
  return Array.from(rows);
}

export function resolveGroup(groups: SkyGroup[], selection: SkySelection): SkyGroup {
  const matching = groups.filter(
    (group) =>
      (!selection.region || group.region === selection.region) &&
      (!selection.freq || group.freq === selection.freq) &&
      (!selection.grid || group.grid === selection.grid),
  );
  const group = matching.find((entry) => entry.count >= 2) || matching[0];
  if (!group) throw new SkyDataError("No observations have been published for this region and wavelength.", 404);
  return group;
}

export async function getSkyObservations(group: SkyGroup, cursor?: string): Promise<SkyPage> {
  if (cursor && !UUID_PATTERN.test(cursor)) throw new SkyDataError("Invalid observation cursor.", 400);
  let after = sql``;
  if (cursor) {
    const [row] = await query<{ observed_at: string }>(sql`
      SELECT observed_at FROM sky WHERE id = ${cursor}::uuid AND region_id = ${group.region}
      AND freq = ${group.freq} AND grid_id = ${group.grid} AND status = 'published'
    `);
    if (!row) throw new SkyDataError("Observation cursor was not found.", 400);
    after = sql`WHERE (observed_at, id) < (${row.observed_at}::timestamptz, ${cursor}::uuid)`;
  }
  const rows = await query<CatalogRow>(sql`
    WITH preferred AS (
      SELECT DISTINCT ON (source_id) * FROM sky WHERE status = 'published'
      AND region_id = ${group.region} AND freq = ${group.freq} AND grid_id = ${group.grid}
      ORDER BY source_id, processing_order DESC, created_at DESC, id DESC
    )
    SELECT ${observationColumns} FROM preferred ${after} ORDER BY observed_at DESC, id DESC LIMIT 51
  `);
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
}

export async function getSkyManifest(selection: SkySelection = {}, suppliedGroups?: SkyGroup[]): Promise<Manifest> {
  const group = resolveGroup(suppliedGroups || (await getSkyGroups()), selection);
  if (group.count < 2)
    throw new SkyDataError("This group needs two accepted observation times before comparison is available.", 404);
  let rows: CatalogRow[];
  if (selection.frameA && selection.frameB) {
    rows = Array.from(
      await query<CatalogRow>(sql`
      SELECT ${observationColumns} FROM sky WHERE status = 'published' AND region_id = ${group.region}
      AND freq = ${group.freq} AND grid_id = ${group.grid} AND id IN (${selection.frameA}::uuid, ${selection.frameB}::uuid)
      ORDER BY observed_at, id
    `),
    );
  } else {
    rows = Array.from(
      await query<CatalogRow>(sql`
      WITH preferred AS (
        SELECT DISTINCT ON (source_id) * FROM sky WHERE status = 'published' AND region_id = ${group.region}
        AND freq = ${group.freq} AND grid_id = ${group.grid}
        ORDER BY source_id, processing_order DESC, created_at DESC, id DESC
      ), dated AS (SELECT DISTINCT ON (observed_at) * FROM preferred ORDER BY observed_at DESC, processing_order DESC, id DESC)
      SELECT ${observationColumns} FROM dated ORDER BY observed_at DESC LIMIT 2
    `),
    );
    rows.reverse();
  }
  if (rows.length !== 2 || rows[0].observedAt === rows[1].observedAt || rows[0].sourceId === rows[1].sourceId) {
    throw new SkyDataError("Choose two accepted observations from different times in the same group.", 400);
  }
  const [a, b] = rows.map((row) => row.metadata);
  if (
    JSON.stringify(a.image) !== JSON.stringify(b.image) ||
    JSON.stringify(a.display_scale) !== JSON.stringify(b.display_scale) ||
    a.quality.reference_id !== b.quality.reference_id
  )
    throw new SkyDataError("These observations have incompatible image calibration.", 400);
  const offset = Math.hypot(
    ...a.quality.registration_shift_pixels.map((value, index) => value - b.quality.registration_shift_pixels[index]),
  );
  if (!Number.isFinite(offset) || offset > 0.5)
    throw new SkyDataError("These observations exceed the comparison alignment tolerance.", 400);
  const warnings = [...new Set(rows.flatMap((row) => row.metadata.warnings))];
  if (rows[0].processingVersion !== rows[1].processingVersion)
    warnings.push("The observations use different QR3 processing revisions.");
  const manifest = parseSkyManifest({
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
}

export async function getSkyPreview(id: string) {
  if (!UUID_PATTERN.test(id)) throw new SkyDataError("This observation was not found.", 404);
  const [row] = await query<{ preview_key: string }>(
    sql`SELECT preview_key FROM sky WHERE id = ${id}::uuid AND status = 'published'`,
  );
  if (!row || !row.preview_key.startsWith(`sky/`) || row.preview_key.split("/").includes(".."))
    throw new SkyDataError("This observation was not found.", 404);
  return row.preview_key;
}
