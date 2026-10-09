import type { Aladin } from "aladin-lite";

import { parseSelection, UUID_PATTERN } from "./selection";

export const INITIAL_CAMERA = { ra: 270, dec: 66.5607, fov: 3.6 };
export const BOOKMARKS = [
  { id: "north-ecliptic-pole", name: "North Ecliptic Pole", position: { ra: 270, dec: 66.5607, fov: 0.6 } },
  { id: "northern-deep-west", name: "Northern Deep Field West", position: { ra: 269.5, dec: 66.7, fov: 0.6 } },
  { id: "northern-deep-east", name: "Northern Deep Field East", position: { ra: 270.5, dec: 66.4, fov: 0.6 } },
];
export const WAVELENGTHS = ["0.910um", "0.931um"];
export type Camera = typeof INITIAL_CAMERA;
export type MapSearch = ReturnType<typeof parseMapSearch>;
export type Coverage = {
  polygons: [number, number][][];
  mask: string;
  mask_size: number;
  shape: [number, number];
  crpix: [number, number];
  crval: [number, number];
  cdelt: [number, number];
  atlas_fraction: number;
};
export type Week = {
  start: string;
  end: string;
  input_count: number;
  wavelength_range_um: [number, number];
  bandwidth_range_um: [number, number];
  observations: { source_id: string; processing_version: string; observed_at: string }[];
};
export type ComparisonSummary = {
  id: string;
  freq: string;
  weeks: [Pick<Week, "start" | "end" | "input_count">, Pick<Week, "start" | "end" | "input_count">];
  coverage: number;
};
export type MapCatalog = { bookmarks: typeof BOOKMARKS; wavelengths: string[]; comparisons: ComparisonSummary[] };
export type MapComparison = {
  id: string;
  freq: string;
  layers: [string, string];
  weeks: [Week, Week];
  brightness_scale: [number, number];
  coverage: Coverage;
  registration: {
    accepted: { pixels: number; valid_fraction: number }[];
    rejected: { reason: string }[];
    native_pixel_limit: number;
  };
  warnings: string[];
  wavelength_limits_um: [number, number];
  tiles: Record<string, number[]>;
};

export function parseMapSearch(input: Record<string, unknown>) {
  const legacy = parseSelection(input);
  const mode = input.mode ?? "explore";
  if (mode !== "explore" && mode !== "spherex") throw new Error("Invalid map mode.");
  const number = (key: string, lower: number, upper: number, fallback: number) => {
    const value = input[key] === undefined ? fallback : Number(input[key]);
    if (!Number.isFinite(value) || value < lower || value > upper) throw new Error(`Invalid ${key}.`);
    return value;
  };
  const comparison = typeof input.comparison === "string" ? input.comparison : undefined;
  if (comparison && !UUID_PATTERN.test(comparison)) throw new Error("Invalid comparison ID.");
  const ra = number("ra", -36000, 36000, INITIAL_CAMERA.ra);
  return {
    ...legacy,
    comparison,
    mode,
    ra: ((ra % 360) + 360) % 360,
    dec: number("dec", -90, 90, INITIAL_CAMERA.dec),
    fov: number("fov", 0.01, 180, INITIAL_CAMERA.fov),
  } as const;
}

export function chooseComparison(catalog: MapCatalog, freq?: string, id?: string) {
  return id
    ? catalog.comparisons.find((row) => row.id === id)
    : catalog.comparisons.find((row) => !freq || row.freq === freq);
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
