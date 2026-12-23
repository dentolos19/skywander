import { afterEach, expect, mock, test } from "bun:test";

import type { MapCatalog } from "../src/lib/atlas/map";
import type { MapSearch } from "../src/lib/sky/map";
import { execute, run } from "./database";
const { resourcePath, timelineIndex } = await import("../src/lib/atlas/map");
const { LABEL_KINDS, parseMapSearch, worldAt } = await import("../src/lib/sky/map");
const { getMapCatalog } = await import("../src/lib/atlas/map.server");
const otherKinds: MapSearch["labels"] = ["nebulae", "clusters", "remnants", "asterisms", "clouds", "doubles"];
const id = "00000000-0000-5000-8000-000000000001";
const snapshot = {
  id,
  region_id: id,
  freq: "0.910um",
  object_prefix: `regions/${id}/${"a".repeat(24)}/snapshots/${id}`,
  assets: ["a/properties"],
  metadata: {
    cutoff_at: "2026-07-23T00:00:00Z",
    first_observed_at: "2026-07-20T00:00:00Z",
    input_count: 1,
    observations: [],
    wavelength_range_um: [0.909, 0.911],
    bandwidth_range_um: [0.02, 0.03],
    assets: ["a/properties"],
    coverage: {
      atlas_fraction: 0.3,
      polygons: [],
      mask: "/////w==",
      mask_size: 2,
      shape: [20, 20],
      crpix: [10.5, 10.5],
      crval: [270, 66.56],
      cdelt: [-0.01, 0.01],
    },
    brightness_scale: [0, 1],
    warnings: [],
    wavelength_limits_um: [0.9, 0.92],
    tiles: { 3: [] },
  },
};
afterEach(() => {
  execute.mockReset();
});

test("map URLs wrap longitude and validate camera and immutable IDs", () => {
  expect(parseMapSearch({})).toMatchObject({ ra: 270, dec: 66.5607, fov: 360 });
  expect(parseMapSearch({ fov: "360" }).fov).toBe(360);
  expect(parseMapSearch({ ra: 12, dec: -20, fov: 3.6 })).toMatchObject({ ra: 12, dec: -20, fov: 3.6 });
  expect(parseMapSearch({ ra: -0.1, dec: 90, fov: 180, request: id }).ra).toBeCloseTo(359.9);
  for (const input of [{ dec: 91 }, { fov: 0 }, { fov: 361 }, { ra: "NaN" }, { request: "../secret" }])
    expect(parseMapSearch(input)).toEqual(parseMapSearch({}));
});

test("shareable labels default to all, accept selected kinds, and allow none", () => {
  const defaults = parseMapSearch({}).labels;
  expect(defaults).toEqual([...LABEL_KINDS]);
  defaults.pop();
  expect(parseMapSearch({}).labels).toEqual([...LABEL_KINDS]);
  expect(parseMapSearch({ labels: "stars,constellations" }).labels).toEqual(["stars", "constellations"]);
  expect(parseMapSearch({ labels: "" }).labels).toEqual([]);
  expect(parseMapSearch({ labels: "stars,galaxies" }).labels).toEqual(["stars", "galaxies"]);
  expect(parseMapSearch({ labels: "stars,planets" }).labels).toEqual(parseMapSearch({}).labels);
});

test("projection links default to all-sky and bound spherical views to a hemisphere", () => {
  expect(parseMapSearch({}).projection).toBe("AIT");
  expect(parseMapSearch({ projection: "AIT", fov: 360 })).toMatchObject({ projection: "AIT", fov: 360 });
  expect(parseMapSearch({ projection: "SIN" })).toMatchObject({ projection: "SIN", fov: 180 });
  expect(parseMapSearch({ projection: "SIN", fov: 360 }).fov).toBe(180);
  expect(parseMapSearch({ projection: "SIN", ra: 12, dec: -20, fov: 3.6 })).toMatchObject({
    projection: "SIN",
    ra: 12,
    dec: -20,
    fov: 3.6,
  });
  expect(parseMapSearch({ projection: "TAN" }).projection).toBe("AIT");
});

test("labels accept URL strings and decoded arrays, then deduplicate in canonical order", () => {
  const fromUrl = Object.fromEntries(new URLSearchParams("labels=galaxies%2Cstars%2Cgalaxies"));
  expect(parseMapSearch(fromUrl).labels).toEqual(["stars", "galaxies"]);
  expect(parseMapSearch({ labels: ["galaxies", "stars", "galaxies"] }).labels).toEqual(["stars", "galaxies"]);
  for (const value of ["objects", "other", ["stars", "planets"]])
    expect(parseMapSearch({ labels: value }).labels).toEqual(parseMapSearch({}).labels);
  expect(parseMapSearch({ labels: "galaxies" }).labels).toEqual(["galaxies"]);
  expect(parseMapSearch({ labels: "stars,stars,stars" }).labels).toEqual(["stars"]);
  expect(parseMapSearch({ labels: "nebulae,clusters,nebulae" }).labels).toEqual(["nebulae", "clusters"]);
  for (const kind of otherKinds) {
    expect(parseMapSearch({ labels: kind }).labels).toEqual([kind]);
    expect(parseMapSearch({ labels: [kind] }).labels).toEqual([kind]);
  }
});

test("map modes default to free exploration and validate explicit analysis links", () => {
  expect(parseMapSearch({}).mode).toBe("explore");
  expect(parseMapSearch({ mode: null }).mode).toBe("explore");
  expect(parseMapSearch({ request: id }).mode).toBe("explore");
  expect(parseMapSearch({ mode: "spherex", request: id }).mode).toBe("spherex");
  const free = parseMapSearch({ mode: "explore", request: id, ra: 12, dec: -20, fov: 50 });
  expect(free.mode).toBe("explore");
  expect(free.request).toBe(id);
  expect(free.ra).toBe(12);
  expect(free.fov).toBe(50);
  expect(parseMapSearch({ mode: "unknown" }).mode).toBe("explore");
});

test("one unusable value in a link does not discard the others", () => {
  expect(parseMapSearch({ mode: "spherex", request: "not-a-region", snapshot: 7, ra: 12, dec: -20, fov: 5 })).toEqual({
    ...parseMapSearch({ mode: "spherex", ra: 12, dec: -20, fov: 5 }),
  });
  expect(parseMapSearch({ mode: "nope", request: id, ra: "east", fov: 5 })).toMatchObject({
    mode: "explore",
    request: id,
    ra: 270,
    fov: 5,
  });
});

test("HiPS paths reject traversal, layer prefixes, directory mismatch and out-of-range tiles", () => {
  expect(resourcePath("Norder6/Dir10000/Npix12345.png")).toBe(true);
  for (const path of [
    "a/properties",
    "b/properties",
    "../properties",
    "Norder6/Dir0/Npix12345.png",
    "Norder6/Dir40000/Npix49152.png",
    "Norder7/Dir0/Npix1.png",
  ])
    expect(resourcePath(path)).toBe(false);
});

test("off-projection pixels cannot crash keyboard navigation", () => {
  const view = { pix2world: mock((): [number, number] | undefined => [270, 66.5607]) };
  expect(worldAt(view, 10, 20)).toEqual([270, 66.5607]);
  expect(view.pix2world).toHaveBeenCalledWith(10, 20);
  view.pix2world.mockImplementation(() => {
    throw new TypeError("undefined is not iterable");
  });
  expect(worldAt(view, 0, 0)).toBeUndefined();
  view.pix2world.mockImplementation(() => undefined);
  expect(worldAt(view, 0, 0)).toBeUndefined();
  view.pix2world.mockImplementation(() => {
    throw new Error("WebGL failure");
  });
  expect(() => worldAt(view, 0, 0)).toThrow("WebGL failure");
});

test("catalog requires a region request and rejects unrelated snapshots", async () => {
  await expect(run(getMapCatalog())).rejects.toThrow("region request is required");
  await expect(run(getMapCatalog("invalid"))).rejects.toThrow("Invalid region request ID");
  execute.mockResolvedValueOnce([]);
  await expect(run(getMapCatalog(id))).rejects.toThrow("not available");
  execute.mockResolvedValueOnce([{ id }]).mockResolvedValueOnce([]);
  await expect(run(getMapCatalog(id, id))).rejects.toThrow("does not belong");
  const summary = { id, freq: "0.910um", cutoff_at: "2026-07-23T00:00:00Z", coverage: 0.3 };
  execute.mockResolvedValueOnce([{ id }]).mockResolvedValueOnce([{ id }]).mockResolvedValueOnce([summary]);
  expect(await run(getMapCatalog(id, id))).toEqual({ snapshots: [summary] });
});

test("snapshot URLs, latest defaults, and historical wavelength changes", async () => {
  const { chooseSnapshot } = await import("../src/lib/atlas/map");
  expect(parseMapSearch({ snapshot: id }).snapshot).toBe(id);
  expect(parseMapSearch({ request: id, snapshot: id }).request).toBe(id);
  expect(parseMapSearch({ request: "../private" }).request).toBeUndefined();
  expect(parseMapSearch({ snapshot: "../private" }).snapshot).toBeUndefined();
  const first = { id, freq: "0.910um", cutoff_at: "2026-07-21T00:00:00Z", coverage: 0.5 };
  const last = { ...first, id: id.replace(/1$/, "2"), cutoff_at: "2026-07-23T00:00:00Z", coverage: 0.9 };
  const other = { ...first, id: id.replace(/1$/, "3"), freq: "0.931um" };
  const catalog: MapCatalog = { snapshots: [first, last, other] };
  expect(chooseSnapshot(catalog, "0.910um")?.id).toBe(last.id);
  expect(chooseSnapshot(catalog, "0.910um", undefined, "2026-07-23T00:00:00+00:00")?.id).toBe(last.id);
  expect(chooseSnapshot(catalog, "0.931um", undefined, last.cutoff_at)?.id).toBe(other.id);
  expect(chooseSnapshot(catalog, undefined, first.id)?.id).toBe(first.id);
  expect(chooseSnapshot(catalog, "0.910um", undefined, "2026-07-20T00:00:00Z")).toBeUndefined();
});

test("timeline selects an exact snapshot before matching the displayed cutoff", () => {
  const first = { id, freq: "0.910um", cutoff_at: "2026-07-23T00:00:00Z", coverage: 0.5 };
  const second = { ...first, id: id.replace(/1$/, "2") };
  const dates = [first, second];
  expect(timelineIndex(dates, second.id, first.cutoff_at)).toBe(1);
  expect(timelineIndex(dates, "missing", "2026-07-23T00:00:00+00:00")).toBe(0);
  expect(timelineIndex(dates, "missing")).toBe(0);
});

test("snapshot assets require publication and never expose storage keys", async () => {
  const { getMapSnapshot, getSnapshotResource } = await import("../src/lib/atlas/map.server");
  execute.mockResolvedValueOnce([
    { ...snapshot, metadata: { ...snapshot.metadata, cell_snapshots: [id.replace(/1$/, "2")] } },
  ]);
  const result = await run(getMapSnapshot(id));
  expect(result.layer).toBe(`/api/sky/tiles/${id}`);
  expect(result).not.toHaveProperty("cell_snapshots");
  expect(result).not.toHaveProperty("layers");
  expect(result).not.toHaveProperty("object_prefix");
  expect(result).not.toHaveProperty("assets");
  expect(result).not.toHaveProperty("weeks");
  for (const object_prefix of [
    `${"a".repeat(24)}/snapshots/${id}`,
    `atlas/${snapshot.object_prefix}`,
    `../${snapshot.object_prefix}`,
    `${"a".repeat(24)}/comparisons/${id}`,
  ]) {
    execute.mockResolvedValueOnce([{ ...snapshot, object_prefix }]);
    await expect(run(getSnapshotResource(id, "properties"))).rejects.toThrow("Invalid map assets");
  }
  execute.mockResolvedValueOnce([snapshot]);
  expect(await run(getSnapshotResource(id, "properties"))).toBe(`${snapshot.object_prefix}/a/properties`);
  const png = "Norder6/Dir0/Npix1.png";
  const tileKey = `regions/${id}/${"a".repeat(24)}/tiles/${"b".repeat(64)}.png`;
  execute.mockResolvedValueOnce([{ ...snapshot, assets: [`a/${png}`], asset_keys: { [`a/${png}`]: tileKey } }]);
  expect(await run(getSnapshotResource(id, png))).toBe(tileKey);
  const regionRoot = `regions/${id}/${"a".repeat(24)}`;
  const migrated = { ...snapshot, object_prefix: `${regionRoot}/snapshots/${id}` };
  execute.mockResolvedValueOnce([migrated]);
  expect(await run(getSnapshotResource(id, "properties"))).toBe(`${migrated.object_prefix}/a/properties`);
  const regionTile = `${regionRoot}/tiles/${"b".repeat(64)}.png`;
  execute.mockResolvedValueOnce([{ ...migrated, assets: [`a/${png}`], asset_keys: { [`a/${png}`]: regionTile } }]);
  expect(await run(getSnapshotResource(id, png))).toBe(regionTile);
  execute.mockResolvedValueOnce([
    {
      ...migrated,
      assets: [`a/${png}`],
      asset_keys: { [`a/${png}`]: `${"a".repeat(24)}/tiles/${"b".repeat(64)}.png` },
    },
  ]);
  await expect(run(getSnapshotResource(id, png))).rejects.toThrow("Invalid shared tile");
  execute.mockResolvedValueOnce([{ ...migrated, region_id: id.replace(/1$/, "2") }]);
  await expect(run(getSnapshotResource(id, "properties"))).rejects.toThrow("Invalid map assets");
  execute.mockResolvedValueOnce([
    { ...snapshot, assets: [`a/${png}`], asset_keys: { [`a/${png}`]: `other/${tileKey}` } },
  ]);
  await expect(run(getSnapshotResource(id, png))).rejects.toThrow("Invalid shared tile");
  execute.mockResolvedValueOnce([snapshot]);
  expect(await run(getSnapshotResource(id, "Norder6/Dir0/Npix1.png"))).toBeNull();
  await expect(run(getSnapshotResource(id, "../aligned.fits"))).rejects.toThrow("Invalid map resource");
  execute.mockResolvedValueOnce([]);
  await expect(run(getMapSnapshot(id))).rejects.toThrow("not available");
});
