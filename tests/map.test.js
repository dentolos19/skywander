import { afterEach, expect, mock, test } from "bun:test";
const execute = mock(async () => []);
const end = mock(async () => {});
mock.module("cloudflare:workers", () => ({ env: {} }));
mock.module("../src/lib/database/database.server", () => ({ getDatabase: () => ({ execute, $client: { end } }) }));
const { BOOKMARKS, chooseComparison, coverageAt, parseMapSearch, resourcePath, worldAt } =
  await import("../src/lib/sky/map");
const { getMapCatalog, getMapComparison, getMapResource } = await import("../src/lib/sky/map.server");
const id = "00000000-0000-5000-8000-000000000001";
const row = {
  id,
  atlas_version: "a".repeat(24),
  freq: "0.910um",
  object_prefix: `atlas/${"a".repeat(24)}/comparisons/${id}`,
  metadata: {
    weeks: [
      { start: "2026-07-20T00:00:00Z", end: "2026-07-27T00:00:00Z", observations: [] },
      { start: "2026-07-27T00:00:00Z", end: "2026-08-03T00:00:00Z", observations: [] },
    ],
    assets: ["a/properties"],
    coverage: { atlas_fraction: 0.3 },
  },
};
afterEach(() => {
  execute.mockReset();
  end.mockClear();
});

test("map URLs wrap longitude and validate camera and immutable IDs", () => {
  expect(parseMapSearch({ ra: -0.1, dec: 90, fov: 180, comparison: id }).ra).toBeCloseTo(359.9);
  for (const input of [{ dec: 91 }, { fov: 0 }, { fov: 181 }, { ra: "NaN" }, { comparison: "../secret" }])
    expect(() => parseMapSearch(input)).toThrow();
  const legacy = parseMapSearch({ frameA: id, frameB: id.replace(/1$/, "2") });
  expect(legacy.frameA).toBe(id);
});

test("map modes default to free exploration and validate explicit analysis links", () => {
  expect(parseMapSearch({}).mode).toBe("explore");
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
  const catalog = {
    comparisons: [
      { id, freq: "0.931um" },
      { id: "other", freq: "0.910um" },
    ],
  };
  expect(chooseComparison(catalog, "0.910um").id).toBe("other");
  expect(chooseComparison(catalog, "0.910um", id).id).toBe(id);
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
  const view = { pix2world: mock(() => [270, 66.5607]) };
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
  const coverage = { crpix: [10.5, 10.5], crval: [359.9, 89], cdelt: [-0.01, 0.01], shape: [20, 20], mask_size: 2 };
  const pixels = new Uint8Array([255, 255, 255, 255]);
  expect(coverageAt(coverage, 359.9, 89, pixels)).toBe(1);
  expect(coverageAt(coverage, -0.1, 89, pixels)).toBe(1);
  expect(coverageAt(coverage, 180, -89, pixels)).toBe(0);
});

test("empty catalog still returns bookmarks and public API responses omit storage prefixes", async () => {
  execute.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
  expect((await getMapCatalog()).bookmarks).toEqual(BOOKMARKS);
  execute.mockResolvedValueOnce([row]);
  const pair = await getMapComparison(id);
  expect(pair.layers).toEqual([`/api/sky/hips/${id}/a`, `/api/sky/hips/${id}/b`]);
  expect(pair.object_prefix).toBeUndefined();
  expect(pair.assets).toBeUndefined();
});

test("catalog queries start together instead of waiting for bookmarks", async () => {
  let release;
  execute
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    )
    .mockResolvedValueOnce([]);
  const pending = getMapCatalog();
  expect(execute).toHaveBeenCalledTimes(2);
  release([]);
  expect((await pending).bookmarks).toEqual(BOOKMARKS);
});

test("resources require a committed comparison and an uploaded asset", async () => {
  execute.mockResolvedValueOnce([]);
  await expect(getMapResource(id, "a", "properties")).rejects.toThrow("not available");
  execute.mockResolvedValueOnce([row]);
  expect(await getMapResource(id, "a", "properties")).toEndWith("/a/properties");
  execute.mockResolvedValueOnce([row]);
  expect(await getMapResource(id, "a", "Norder6/Dir0/Npix1.png")).toBeNull();
  execute.mockResolvedValueOnce([row]);
  await expect(getMapResource(id, "b", "properties")).rejects.toThrow("not published");
});

test("late weeks replace catalog bridges while immutable comparison links remain valid", async () => {
  const make = (a, b, suffix) => ({
    ...row,
    id: id.replace(/1$/, suffix),
    metadata: {
      ...row.metadata,
      weeks: [
        { start: a, end: "end" },
        { start: b, end: "end" },
      ],
    },
  });
  const start = "2026-07-20",
    middle = "2026-07-27",
    endDate = "2026-08-03";
  const bridge = make(start, endDate, "1"),
    first = make(start, middle, "2"),
    second = make(middle, endDate, "3");
  execute.mockResolvedValueOnce([]).mockResolvedValueOnce([bridge, first, second]);
  const catalog = await getMapCatalog();
  expect(catalog.comparisons).toHaveLength(2);
  expect(catalog.comparisons.map((pair) => pair.id)).not.toContain(bridge.id);
  execute.mockResolvedValueOnce([bridge]);
  expect((await getMapComparison(bridge.id)).id).toBe(bridge.id);
});
