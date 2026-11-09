import type { Aladin } from "aladin-lite";
import { DateTime, Effect, Predicate, Schema, SchemaGetter, SchemaParser } from "effect";

import { Pair, Timestamp } from "#/lib/manifest";

import { CandidateKey } from "./candidates";
import { parseSelection, Uuid } from "./selection";

export const INITIAL_CAMERA = { ra: 270, dec: 66.5607, fov: 360 };
export const PROJECTION_FOV = { AIT: 360, SIN: 180 };
export const BOOKMARKS = [
  { id: "north-ecliptic-pole", name: "North Ecliptic Pole", position: { ra: 270, dec: 66.5607, fov: 0.6 } },
  { id: "northern-deep-west", name: "Northern Deep Field West", position: { ra: 269.5, dec: 66.7, fov: 0.6 } },
  { id: "northern-deep-east", name: "Northern Deep Field East", position: { ra: 270.5, dec: 66.4, fov: 0.6 } },
];
export const WAVELENGTHS = ["0.910um", "0.931um"];
const OTHER_LABEL_KINDS = ["nebulae", "clusters", "remnants", "asterisms", "clouds", "doubles"] as const;
export const LABEL_KINDS = ["stars", "galaxies", ...OTHER_LABEL_KINDS, "constellations"] as const;
export const Camera = Schema.Struct({ ra: Schema.Finite, dec: Schema.Finite, fov: Schema.Finite });
export type Camera = typeof Camera.Type;
export type MapSearch = ReturnType<typeof parseMapSearch>;
export const Bookmark = Schema.Struct({ id: Schema.String, name: Schema.String, position: Camera });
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
export const WeekSummary = Schema.Struct({
  start: Timestamp,
  end: Timestamp,
  input_count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});
export const Week = Schema.StructWithRest(
  Schema.Struct({
    ...WeekSummary.fields,
    wavelength_range_um: Pair,
    bandwidth_range_um: Pair,
    observations: Schema.mutable(
      Schema.Array(
        Schema.Struct({
          source_id: Schema.String,
          processing_version: Schema.String,
          observed_at: Timestamp,
        }),
      ),
    ),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);
export type Week = typeof Week.Type;
export const ComparisonSummary = Schema.Struct({
  id: Uuid,
  freq: Schema.String,
  weeks: Schema.mutable(Schema.Tuple([WeekSummary, WeekSummary])),
  coverage: Schema.Finite,
});
export type ComparisonSummary = typeof ComparisonSummary.Type;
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
  observations: Week.schema.fields.observations,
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
  bookmarks: Schema.mutable(Schema.Array(Bookmark)),
  wavelengths: Schema.mutable(Schema.Array(Schema.String)),
  comparisons: Schema.mutable(Schema.Array(ComparisonSummary)),
  snapshots: Schema.mutable(Schema.Array(SnapshotSummary)),
});
export type MapCatalog = typeof MapCatalog.Type;
export const ComparisonMetadata = Schema.StructWithRest(
  Schema.Struct({
    weeks: Schema.mutable(Schema.Tuple([Week, Week])),
    brightness_scale: Pair,
    coverage: Coverage,
    registration: Schema.StructWithRest(
      Schema.Struct({
        accepted: Schema.mutable(
          Schema.Array(
            Schema.StructWithRest(Schema.Struct({ pixels: Schema.Finite, valid_fraction: Schema.Finite }), [
              Schema.Record(Schema.String, Schema.Unknown),
            ]),
          ),
        ),
        rejected: Schema.mutable(
          Schema.Array(
            Schema.StructWithRest(Schema.Struct({ reason: Schema.String }), [
              Schema.Record(Schema.String, Schema.Unknown),
            ]),
          ),
        ),
        native_pixel_limit: Schema.Finite,
      }),
      [Schema.Record(Schema.String, Schema.Unknown)],
    ),
    warnings: Schema.mutable(Schema.Array(Schema.String)),
    wavelength_limits_um: Pair,
    tiles: Schema.Record(
      Schema.String.check(Schema.isPattern(/^[3-6]$/)),
      Schema.mutable(Schema.Array(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)))),
    ),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);
export const MapComparison = Schema.StructWithRest(
  Schema.Struct({
    ...ComparisonMetadata.schema.fields,
    id: Uuid,
    freq: Schema.String,
    layers: Schema.mutable(Schema.Tuple([Schema.String, Schema.String])),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);
export type MapComparison = typeof MapComparison.Type;

const cameraNumber = (lower: number, upper: number, fallback: number) =>
  Schema.Unknown.pipe(
    Schema.decodeTo(Schema.Finite.check(Schema.isBetween({ minimum: lower, maximum: upper })), {
      decode: SchemaGetter.transform(Number),
      encode: SchemaGetter.passthrough(),
    }),
    Schema.withDecodingDefault(Effect.succeed(fallback)),
  );
const labelKinds = Schema.mutable(Schema.Array(Schema.Literals(LABEL_KINDS)));
const labels = Schema.Union([Schema.String, Schema.Array(Schema.Literals([...LABEL_KINDS, "objects", "other"]))]).pipe(
  Schema.decodeTo(labelKinds, {
    decode: SchemaGetter.transformEffect((value, options) =>
      SchemaParser.decodeUnknownEffect(labelKinds)(
        (Predicate.isString(value) ? (value === "" ? [] : value.split(",")) : value).flatMap((kind) =>
          kind === "objects" ? ["galaxies", ...OTHER_LABEL_KINDS] : kind === "other" ? [...OTHER_LABEL_KINDS] : [kind],
        ),
        options,
      ).pipe(Effect.map((selected) => LABEL_KINDS.filter((kind) => selected.includes(kind)))),
    ),
    encode: SchemaGetter.transform((value) => value.join(",")),
  }),
  Schema.withDecodingDefault(Effect.succeed(LABEL_KINDS.join(","))),
);
const MapSearchInput = Schema.Struct({
  projection: Schema.Literals(["AIT", "SIN"]).pipe(Schema.withDecodingDefault(Effect.succeed("AIT" as const))),
  snapshot: Schema.optional(Schema.Union([Uuid, Schema.Literal("")])),
  comparison: Schema.optional(Schema.Union([Uuid, Schema.Literal("")])),
  candidate: Schema.optional(Schema.Union([CandidateKey, Schema.Literal("")])),
  labels,
  mode: Schema.NullOr(Schema.Literals(["explore", "spherex"]).annotate({ message: "Invalid map mode." })).pipe(
    Schema.decodeTo(Schema.Literals(["explore", "spherex"]), {
      decode: SchemaGetter.transform((mode) => mode ?? "explore"),
      encode: SchemaGetter.passthrough(),
    }),
    Schema.withDecodingDefault(Effect.succeed("explore" as const)),
  ),
  ra: cameraNumber(-36000, 36000, INITIAL_CAMERA.ra),
  dec: cameraNumber(-90, 90, INITIAL_CAMERA.dec),
  fov: cameraNumber(0.01, 360, INITIAL_CAMERA.fov),
});
export function parseMapSearch(input: Record<string, unknown>) {
  const legacy = parseSelection(input);
  const search = Schema.decodeUnknownSync(MapSearchInput)(input);
  return {
    ...legacy,
    ...search,
    ra: ((search.ra % 360) + 360) % 360,
    fov: Math.min(search.fov, PROJECTION_FOV[search.projection]),
  };
}

export function chooseComparison(catalog: MapCatalog, freq?: string, id?: string) {
  return id
    ? catalog.comparisons.find((row) => row.id === id)
    : catalog.comparisons.find((row) => !freq || row.freq === freq);
}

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

export function worldAt(view: Pick<Aladin, "pix2world">, x: number, y: number) {
  try {
    return view.pix2world(x, y);
  } catch (error) {
    // shortcut: Aladin 3.8.2 throws off-projection; remove when upstream handles missing coordinates.
    if (!(error instanceof TypeError)) throw error;
  }
}

export function coverageAt(coverage: Coverage, ra: number, dec: number, pixels: Uint8Array) {
  const rad = Math.PI / 180;
  const lat = dec * rad,
    origin = coverage.crval[1] * rad,
    delta = (ra - coverage.crval[0]) * rad;
  const divisor = Math.sin(origin) * Math.sin(lat) + Math.cos(origin) * Math.cos(lat) * Math.cos(delta);
  if (divisor <= 0) return 0;
  const x =
    ((Math.cos(lat) * Math.sin(delta)) / divisor / rad / coverage.cdelt[0] + coverage.crpix[0] - 1 + 0.5) /
    coverage.shape[1];
  const y =
    ((Math.cos(origin) * Math.sin(lat) - Math.sin(origin) * Math.cos(lat) * Math.cos(delta)) /
      divisor /
      rad /
      coverage.cdelt[1] +
      coverage.crpix[1] -
      1 +
      0.5) /
    coverage.shape[0];
  if (x < 0 || x >= 1 || y < 0 || y >= 1) return 0;
  return pixels[Math.floor(y * coverage.mask_size) * coverage.mask_size + Math.floor(x * coverage.mask_size)] / 255;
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
