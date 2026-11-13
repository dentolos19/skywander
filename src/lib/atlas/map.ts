import { DateTime, Schema } from "effect";

import { Pair, Timestamp } from "#/lib/manifest";

import { Uuid } from "./selection";

export const WAVELENGTHS = ["0.910um", "0.931um"];
export const Coverage = Schema.Struct({
  polygons: Schema.mutable(Schema.Array(Schema.mutable(Schema.Array(Pair)))),
  mask: Schema.String.check(Schema.isPattern(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/)),
  mask_size: Schema.Int.check(Schema.isGreaterThan(0)),
  shape: Schema.mutable(
    Schema.Tuple([Schema.Int.check(Schema.isGreaterThan(0)), Schema.Int.check(Schema.isGreaterThan(0))]),
  ),
  crpix: Pair,
  crval: Pair,
  cdelt: Pair.check(Schema.makeFilter((pair) => pair.every((value) => value !== 0))),
  atlas_fraction: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
}).check(
  Schema.makeFilter(
    (coverage) =>
      (coverage.mask.length > 0 && atob(coverage.mask).length === coverage.mask_size ** 2) || "Invalid coverage mask.",
  ),
);
export type Coverage = typeof Coverage.Type;
export const SnapshotSummary = Schema.Struct({
  id: Uuid,
  freq: Schema.String,
  cutoff_at: Timestamp,
  coverage: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
});
export type SnapshotSummary = typeof SnapshotSummary.Type;
export const SnapshotMetadata = Schema.Struct({
  cell_snapshots: Schema.optional(Schema.mutable(Schema.Array(Uuid))),
  cutoff_at: Timestamp,
  first_observed_at: Timestamp,
  input_count: Schema.Int.check(Schema.isGreaterThan(0)),
  observations: Schema.mutable(
    Schema.Array(
      Schema.Struct({
        source_id: Schema.String,
        processing_version: Schema.String,
        observed_at: Timestamp,
      }),
    ),
  ),
  brightness_scale: Pair,
  coverage: Coverage,
  wavelength_limits_um: Pair,
  wavelength_range_um: Pair,
  bandwidth_range_um: Pair,
  warnings: Schema.mutable(Schema.Array(Schema.String)),
  tiles: Schema.Record(
    Schema.String.check(Schema.isPattern(/^[3-6]$/)),
    Schema.mutable(Schema.Array(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)))),
  ),
});
export const MapSnapshot = Schema.Struct({
  ...SnapshotMetadata.fields,
  id: Uuid,
  freq: Schema.String,
  layer: Schema.String,
  layers: Schema.optional(Schema.mutable(Schema.Array(Schema.String))),
});
export type MapSnapshot = typeof MapSnapshot.Type;
export const MapCatalog = Schema.Struct({
  snapshots: Schema.mutable(Schema.Array(SnapshotSummary)),
});
export type MapCatalog = typeof MapCatalog.Type;

export function chooseSnapshot(catalog: MapCatalog, freq?: string, id?: string, cutoff?: string) {
  if (id) return catalog.snapshots.find((row) => row.id === id);
  const limit = cutoff ? DateTime.toEpochMillis(DateTime.makeUnsafe(cutoff)) : Infinity;
  const rows = catalog.snapshots
    .filter(
      (row) => (!freq || row.freq === freq) && DateTime.toEpochMillis(DateTime.makeUnsafe(row.cutoff_at)) <= limit,
    )
    .sort(
      (a, b) =>
        DateTime.toEpochMillis(DateTime.makeUnsafe(b.cutoff_at)) -
        DateTime.toEpochMillis(DateTime.makeUnsafe(a.cutoff_at)),
    );
  return rows[0];
}

export function timelineIndex(snapshots: readonly SnapshotSummary[], id?: string, cutoff?: string) {
  const exact = snapshots.findIndex((snapshot) => snapshot.id === id);
  if (exact !== -1) return exact;
  if (!cutoff) return 0;
  const timestamp = DateTime.toEpochMillis(DateTime.makeUnsafe(cutoff));
  return Math.max(
    0,
    snapshots.findIndex((snapshot) => DateTime.toEpochMillis(DateTime.makeUnsafe(snapshot.cutoff_at)) === timestamp),
  );
}

export function resourcePath(layer: string, resource: string) {
  if (!/^[ab]$/.test(layer)) return false;
  if (["properties", "Moc.fits", "coverage.json", "Norder3/Allsky.png"].includes(resource)) return true;
  const tile = /^Norder([3-6])\/Dir(0|[1-9]\d*)\/Npix(0|[1-9]\d*)\.png$/.exec(resource);
  if (!tile) return false;
  const order = Number(tile[1]),
    directory = Number(tile[2]),
    pixel = Number(tile[3]);
  return pixel < 12 * 4 ** order && directory === Math.floor(pixel / 10000) * 10000;
}
