import { expect, test } from "bun:test";

import { CONSTELLATIONS } from "../src/lib/sky/constellations";
import { LABEL_LAYERS, SKY_LABELS } from "../src/lib/sky/labels";
import { objectPreview, previewSource, SKY_LIBRARY } from "../src/lib/sky/library";

test("library follows catalog categories and uses constellation framing", () => {
  expect(SKY_LIBRARY.map(({ id }) => id)).toEqual(["all", ...LABEL_LAYERS.map(({ id }) => id)]);
  for (const { id, objects } of SKY_LIBRARY) {
    if (id === "all") continue;
    expect(objects).toHaveLength(id === "constellations" ? 88 : SKY_LABELS[id].length);
  }
  const [name, , ra, dec, fov] = CONSTELLATIONS[0];
  expect(SKY_LIBRARY.find(({ id }) => id === "constellations")?.objects[0]).toEqual({
    name,
    ra,
    dec,
    fov,
    type: "Constellation",
  });
});

test("All includes every category without merging objects that share a name", () => {
  const all = SKY_LIBRARY.find(({ id }) => id === "all")!.objects;
  expect(all).toEqual(SKY_LIBRARY.filter(({ id }) => id !== "all").flatMap(({ objects }) => objects));
  expect(all.filter(({ name }) => name === "Markeb")).toHaveLength(2);
  expect(all.filter(({ type }) => type === "Constellation")).toHaveLength(88);
});

test("preview URLs use catalog coordinates and bounded fields", () => {
  const star = SKY_LIBRARY.find(({ id }) => id === "stars")!.objects[0];
  expect(objectPreview(star)).toBe(`/api/sky/previews/v1/${star.ra}_${star.dec}_2.jpg`);
  const url = new URL(previewSource(star));
  expect(url.origin).toBe("https://skyview.gsfc.nasa.gov");
  expect(url.searchParams.get("position")).toBe(`${star.ra},${star.dec}`);
  expect(url.searchParams.get("survey")).toBe("DSS2 Red");
  expect(url.searchParams.get("size")).toBe(`2,${2 / 1.5}`);
  expect(url.searchParams.get("pixels")).toBe("480,320");
  expect(url.searchParams.get("Return")).toBe("jpeg");
  expect(new URL(previewSource({ ...star, type: "Galaxy" })).searchParams.get("size")).toBe(`1,${1 / 1.5}`);
  expect(new URL(previewSource({ ...star, fov: 90 })).searchParams.get("size")).toBe(`20,${20 / 1.5}`);
  const galaxies = SKY_LIBRARY.find(({ id }) => id === "galaxies")!.objects;
  for (const [id, width] of [
    ["PGC 17223", 12],
    ["NGC 292", 7],
    ["M31", 4.5],
    ["M33", 1.5],
  ] as const) {
    const object = galaxies.find(({ name }) => name.endsWith(` · ${id}`))!;
    expect(new URL(previewSource(object)).searchParams.get("size")).toBe(`${width},${width / 1.5}`);
  }
});
