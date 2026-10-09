import { sql } from "drizzle-orm";

import { query } from "./catalog.server";
import { SkyDataError } from "./manifest.server";
import { BOOKMARKS, WAVELENGTHS, resourcePath, type MapCatalog, type MapComparison } from "./map";
import { UUID_PATTERN } from "./selection";

type PairRow = {
  id: string;
  atlas_version: string;
  freq: string;
  object_prefix: string;
  metadata: MapComparison & { assets: string[] };
  created_at: string;
};

export async function getMapCatalog(): Promise<MapCatalog> {
  const [bookmarks, pairs] = await Promise.all([
    query<(typeof BOOKMARKS)[number]>(sql`SELECT id,name,position FROM sky_bookmarks ORDER BY display_order,id`),
    query<PairRow>(sql`
    SELECT DISTINCT ON (c.atlas_version,c.freq,a.week_start,b.week_start) c.*
    FROM sky_comparisons c JOIN sky_mosaics a ON a.id=c.mosaic_a JOIN sky_mosaics b ON b.id=c.mosaic_b
    WHERE NOT EXISTS (
      SELECT 1 FROM sky_mosaics middle WHERE middle.atlas_version=c.atlas_version AND middle.freq=c.freq
      AND middle.week_start>a.week_start AND middle.week_start<b.week_start
    )
    ORDER BY c.atlas_version,c.freq,a.week_start,b.week_start,c.created_at DESC,c.id DESC
    `),
  ]);
  pairs.sort(
    (a, b) =>
      b.metadata.weeks[1].start.localeCompare(a.metadata.weeks[1].start) ||
      new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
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
}

export async function getMapComparison(id: string): Promise<MapComparison> {
  const row = await comparisonRow(id);
  const { assets: _assets, ...metadata } = row.metadata;
  return { ...metadata, id: row.id, freq: row.freq, layers: [`/api/sky/hips/${id}/a`, `/api/sky/hips/${id}/b`] };
}

async function comparisonRow(id: string) {
  if (!UUID_PATTERN.test(id)) throw new SkyDataError("Invalid comparison ID.", 400);
  const [row] = await query<PairRow>(
    sql`SELECT id,freq,object_prefix,metadata FROM sky_comparisons WHERE id=${id}::uuid`,
  );
  if (!row) throw new SkyDataError("This weekly comparison is not available.", 404);
  return row;
}

export async function getMapResource(id: string, layer: string, path: string) {
  if (!resourcePath(layer, path)) throw new SkyDataError("Invalid map resource.", 404);
  const row = await comparisonRow(id);
  if (
    !/^atlas\/[a-f0-9]{24}\/comparisons\/[a-f0-9-]{36}$/.test(row.object_prefix) ||
    !row.object_prefix.endsWith(`/comparisons/${row.id}`)
  )
    throw new SkyDataError("Invalid map assets.");
  if (!row.metadata.assets.includes(`${layer}/${path}`)) {
    if (path.endsWith(".png") && path !== "Norder3/Allsky.png") return null;
    throw new SkyDataError("Map resource was not published.", 404);
  }
  return `${row.object_prefix}/${layer}/${path}`;
}
