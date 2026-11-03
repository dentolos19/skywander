import { afterEach, expect, mock, test } from "bun:test";

import type { Coverage, MapCatalog, MapSearch } from "../src/lib/atlas/map";
import { end, execute, run } from "./database";
const { BOOKMARKS, LABEL_KINDS, chooseComparison, coverageAt, parseMapSearch, resourcePath, worldAt } =
  await import("../src/lib/atlas/map");
const { getMapCatalog, getMapComparison, getMapResource } = await import("../src/lib/atlas/map.server");
const otherKinds: MapSearch["labels"] = ["nebulae", "clusters", "remnants", "asterisms", "clouds", "doubles"];
const id = "00000000-0000-5000-8000-000000000001";
const row = {
  id,
  atlas_version: "a".repeat(24),
  freq: "0.910um",
  object_prefix: `${"a".repeat(24)}/comparisons/${id}`,
  created_at: "2026-08-04T00:00:00Z",
  metadata: {
    weeks: [
      {
        start: "2026-07-20T00:00:00Z",
        end: "2026-07-27T00:00:00Z",
        input_count: 1,
        wavelength_range_um: [0.909, 0.911],
        bandwidth_range_um: [0.02, 0.03],
        observations: [],
      },
      {
        start: "2026-07-27T00:00:00Z",
        end: "2026-08-03T00:00:00Z",
        input_count: 1,
        wavelength_range_um: [0.909, 0.911],
        bandwidth_range_um: [0.02, 0.03],
        observations: [],
      },
    ],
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
    registration: { accepted: [], rejected: [], native_pixel_limit: 0.5 },
    warnings: [],
    wavelength_limits_um: [0.9, 0.92],
    tiles: { 3: [] },
  },
};
afterEach(() => {
  execute.mockReset();
  end.mockClear();
});

test("map URLs wrap longitude and validate camera and immutable IDs", () => {
  expect(parseMapSearch({})).toMatchObject({ ra: 270, dec: 66.5607, fov: 360 });
  expect(parseMapSearch({ fov: "360" }).fov).toBe(360);
  expect(parseMapSearch({ ra: 12, dec: -20, fov: 3.6 })).toMatchObject({ ra: 12, dec: -20, fov: 3.6 });
  expect(parseMapSearch({ ra: -0.1, dec: 90, fov: 180, comparison: id }).ra).toBeCloseTo(359.9);
  for (const input of [{ dec: 91 }, { fov: 0 }, { fov: 361 }, { ra: "NaN" }, { comparison: "../secret" }])
    expect(() => parseMapSearch(input)).toThrow();
  const legacy = parseMapSearch({ frameA: id, frameB: id.replace(/1$/, "2") });
  expect(legacy.frameA).toBe(id);
  expect(legacy.labels).toEqual([...LABEL_KINDS]);
});

test("shareable labels default to all, accept selected kinds, and allow none", () => {
  const defaults = parseMapSearch({}).labels;
  expect(defaults).toEqual([...LABEL_KINDS]);
  defaults.pop();
  expect(parseMapSearch({}).labels).toEqual([...LABEL_KINDS]);
  expect(parseMapSearch({ labels: "stars,constellations" }).labels).toEqual(["stars", "constellations"]);
  expect(parseMapSearch({ labels: "" }).labels).toEqual([]);
  expect(parseMapSearch({ labels: "stars,galaxies" }).labels).toEqual(["stars", "galaxies"]);
  expect(() => parseMapSearch({ labels: "stars,planets" })).toThrow();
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
  expect(() => parseMapSearch({ projection: "TAN" })).toThrow();
});

test("labels accept URL strings and decoded arrays, then deduplicate in canonical order", () => {
  const fromUrl = Object.fromEntries(new URLSearchParams("labels=objects%2Cstars%2Cobjects"));
  expect(parseMapSearch(fromUrl).labels).toEqual(["stars", "galaxies", ...otherKinds]);
  expect(parseMapSearch({ labels: ["objects", "stars", "objects"] }).labels).toEqual([
    "stars",
    "galaxies",
    ...otherKinds,
  ]);
  expect(parseMapSearch({ labels: "objects" }).labels).toEqual(["galaxies", ...otherKinds]);
  expect(parseMapSearch({ labels: "other" }).labels).toEqual(otherKinds);
  expect(parseMapSearch({ labels: "galaxies" }).labels).toEqual(["galaxies"]);
  expect(parseMapSearch({ labels: "stars,stars,stars" }).labels).toEqual(["stars"]);
  expect(parseMapSearch({ labels: ["other", "nebulae", "other"] }).labels).toEqual(otherKinds);
  expect(parseMapSearch({ labels: "nebulae,clusters,nebulae" }).labels).toEqual(["nebulae", "clusters"]);
  for (const kind of otherKinds) {
    expect(parseMapSearch({ labels: kind }).labels).toEqual([kind]);
    expect(parseMapSearch({ labels: [kind] }).labels).toEqual([kind]);
  }
  expect(() => parseMapSearch({ labels: ["stars", "planets"] })).toThrow();
});

test("map modes default to free exploration and validate explicit analysis links", () => {
  expect(parseMapSearch({}).mode).toBe("explore");
  expect(parseMapSearch({ mode: null }).mode).toBe("explore");
  expect(parseMapSearch({ comparison: id }).mode).toBe("explore");
  expect(parseMapSearch({ mode: "spherex", comparison: id }).mode).toBe("spherex");
  const free = parseMapSearch({ mode: "explore", comparison: id, ra: 12, dec: -20, fov: 50 });
  expect(free.mode).toBe("explore");
  expect(free.comparison).toBe(id);
  expect(free.ra).toBe(12);
  expect(free.fov).toBe(50);
  expect(() => parseMapSearch({ mode: "unknown" })).toThrow("Invalid map mode.");
});

test("comparison defaults stay in one wavelength and explicit old links remain addressable", () => {
  const week = { start: "2026-07-20T00:00:00Z", end: "2026-07-27T00:00:00Z", input_count: 1 };
  const catalog: MapCatalog = {
    bookmarks: [],
    wavelengths: [],
    snapshots: [],
    comparisons: [
      { id, freq: "0.931um", weeks: [week, week], coverage: 0.5 },
      { id: "other", freq: "0.910um", weeks: [week, week], coverage: 0.5 },
    ],
  };
  expect(chooseComparison(catalog, "0.910um")?.id).toBe("other");
  expect(chooseComparison(catalog, "0.910um", id)?.id).toBe(id);
  expect(chooseComparison(catalog, "0.910um", "missing")).toBeUndefined();
});

test("HiPS paths reject traversal, invalid layers, directory mismatch and out-of-range tiles", () => {
  expect(resourcePath("a", "Norder6/Dir10000/Npix12345.png")).toBe(true);
  for (const [layer, path] of [
    ["c", "properties"],
    ["a", "../properties"],
    ["a", "Norder6/Dir0/Npix12345.png"],
    ["b", "Norder6/Dir40000/Npix49152.png"],
    ["a", "Norder7/Dir0/Npix1.png"],
  ])
    expect(resourcePath(layer, path)).toBe(false);
});

test("off-projection pixels cannot crash coverage or keyboard navigation", () => {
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

test("coverage follows TAN coordinates at wrapping longitudes and polar centers", () => {
  const coverage: Coverage = {
    crpix: [10.5, 10.5],
    crval: [359.9, 89],
    cdelt: [-0.01, 0.01],
    shape: [20, 20],
    mask_size: 2,
    mask: "/////w==",
    polygons: [],
    atlas_fraction: 1,
  };
  const pixels = new Uint8Array([255, 255, 255, 255]);
  expect(coverageAt(coverage, 359.9, 89, pixels)).toBe(1);
  expect(coverageAt(coverage, -0.1, 89, pixels)).toBe(1);
  expect(coverageAt(coverage, 180, -89, pixels)).toBe(0);
});

test("empty catalog still returns bookmarks and public API responses omit storage prefixes", async () => {
  execute.mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([]);
  expect((await run(getMapCatalog())).bookmarks).toEqual(BOOKMARKS);
  execute.mockResolvedValueOnce([row]);
  const pair = await run(getMapComparison(id));
  expect(pair.layers).toEqual([`/api/sky/hips/${id}/a`, `/api/sky/hips/${id}/b`]);
  expect(pair).not.toHaveProperty("object_prefix");
  expect(pair).not.toHaveProperty("assets");
});

test("catalog queries start together instead of waiting for bookmarks", async () => {
  let release: (value: unknown[]) => void = () => {
    throw new Error("Query did not start.");
  };
  execute
    .mockImplementationOnce(
      () =>
        new Promise<unknown[]>((resolve) => {
          release = resolve;
        }),
    )
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([]);
  const pending = run(getMapCatalog());
  await Promise.resolve();
  expect(execute).toHaveBeenCalledTimes(3);
  release([]);
  expect((await pending).bookmarks).toEqual(BOOKMARKS);
});

test("resources require a committed comparison and an uploaded asset", async () => {
  execute.mockResolvedValueOnce([]);
  await expect(run(getMapResource(id, "a", "properties"))).rejects.toThrow("not available");
  execute.mockResolvedValueOnce([row]);
  expect(await run(getMapResource(id, "a", "properties"))).toEndWith("/a/properties");
  execute.mockResolvedValueOnce([row]);
  expect(await run(getMapResource(id, "a", "Norder6/Dir0/Npix1.png"))).toBeNull();
  execute.mockResolvedValueOnce([row]);
  await expect(run(getMapResource(id, "b", "properties"))).rejects.toThrow("not published");
});

test("late weeks replace catalog bridges while immutable comparison links remain valid", async () => {
  const make = (a: string, b: string, suffix: string) => ({
    ...row,
    id: id.replace(/1$/, suffix),
    metadata: {
      ...row.metadata,
      weeks: [
        { ...row.metadata.weeks[0], start: a, end: b },
        { ...row.metadata.weeks[1], start: b, end: "2026-08-10" },
      ],
    },
  });
  const start = "2026-07-20",
    middle = "2026-07-27",
    endDate = "2026-08-03";
  const bridge = make(start, endDate, "1"),
    first = make(start, middle, "2"),
    second = make(middle, endDate, "3");
  execute.mockResolvedValueOnce([]).mockResolvedValueOnce([bridge, first, second]).mockResolvedValueOnce([]);
  const catalog = await run(getMapCatalog());
  expect(catalog.comparisons).toHaveLength(2);
  expect(catalog.comparisons.map((pair) => pair.id)).not.toContain(bridge.id);
  execute.mockResolvedValueOnce([bridge]);
  expect((await run(getMapComparison(bridge.id))).id).toBe(bridge.id);
});

test("resources reject obsolete or malformed stored prefixes", async () => {
  for (const prefix of [
    `atlas/${row.object_prefix}`,
    `../${row.object_prefix}`,
    row.object_prefix.replace(id, "00000000-0000-4000-8000-000000000002"),
  ]) {
    execute.mockResolvedValueOnce([{ ...row, object_prefix: prefix }]);
    await expect(run(getMapResource(id, "a", "properties"))).rejects.toThrow("Invalid map assets");
  }
});

test("snapshot URLs, latest defaults, and historical wavelength changes", async () => {
  const { chooseSnapshot } = await import("../src/lib/atlas/map");
  expect(parseMapSearch({ snapshot: id }).snapshot).toBe(id);
  expect(() => parseMapSearch({ snapshot: "../private" })).toThrow();
  const first = { id, freq: "0.910um", cutoff_at: "2026-07-21T00:00:00Z", coverage: 0.5 };
  const last = { ...first, id: id.replace(/1$/, "2"), cutoff_at: "2026-07-23T00:00:00Z", coverage: 0.9 };
  const other = { ...first, id: id.replace(/1$/, "3"), freq: "0.931um" };
  const catalog: MapCatalog = { bookmarks: [], wavelengths: [], comparisons: [], snapshots: [first, last, other] };
  expect(chooseSnapshot(catalog, "0.910um")?.id).toBe(last.id);
  expect(chooseSnapshot(catalog, "0.910um", undefined, "2026-07-23T00:00:00+00:00")?.id).toBe(last.id);
  expect(chooseSnapshot(catalog, "0.931um", undefined, last.cutoff_at)?.id).toBe(other.id);
  expect(chooseSnapshot(catalog, undefined, first.id)?.id).toBe(first.id);
  expect(chooseSnapshot(catalog, "0.910um", undefined, "2026-07-20T00:00:00Z")).toBeUndefined();
});

test("snapshot assets require publication and never expose storage keys", async () => {
  const { getMapSnapshot, getSnapshotResource } = await import("../src/lib/atlas/map.server");
  const snapshot = {
    ...row,
    assets: row.metadata.assets,
    object_prefix: `${"a".repeat(24)}/snapshots/${id}`,
    metadata: {
      ...row.metadata,
      ...row.metadata.weeks[0],
      cutoff_at: "2026-07-23T00:00:00Z",
      first_observed_at: "2026-07-20T00:00:00Z",
    },
  };
  execute.mockResolvedValueOnce([snapshot]);
  const result = await run(getMapSnapshot(id));
  expect(result.layer).toBe(`/api/sky/tiles/${id}`);
  expect(result).not.toHaveProperty("object_prefix");
  expect(result).not.toHaveProperty("assets");
  expect(result).not.toHaveProperty("weeks");
  for (const object_prefix of [`atlas/${snapshot.object_prefix}`, `../${snapshot.object_prefix}`, row.object_prefix]) {
    execute.mockResolvedValueOnce([{ ...snapshot, object_prefix }]);
    await expect(run(getSnapshotResource(id, "properties"))).rejects.toThrow("Invalid map assets");
  }
  execute.mockResolvedValueOnce([snapshot]);
  expect(await run(getSnapshotResource(id, "properties"))).toBe(`${snapshot.object_prefix}/a/properties`);
  const png = "Norder6/Dir0/Npix1.png";
  const tileKey = `${"a".repeat(24)}/tiles/${"b".repeat(64)}.png`;
  execute.mockResolvedValueOnce([{ ...snapshot, assets: [`a/${png}`], asset_keys: { [`a/${png}`]: tileKey } }]);
  expect(await run(getSnapshotResource(id, png))).toBe(tileKey);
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
