import { expect, test } from "bun:test";

import { CONSTELLATIONS } from "../src/lib/sky/constellations";
import { LABEL_LAYERS, SKY_LABELS } from "../src/lib/sky/labels";
import { objectPreview, SKY_LIBRARY } from "../src/lib/sky/library";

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
  const url = new URL(objectPreview(star));
  expect(url.origin).toBe("https://gsss.stsci.edu");
  expect(url.searchParams.get("POS")).toBe(`${star.ra},${star.dec}`);
  expect(url.searchParams.get("SIZE")).toBe("0.2");
  expect(url.searchParams.get("ISIZE")).toBe("320");
  expect(new URL(objectPreview({ ...star, type: "Galaxy" })).searchParams.get("SIZE")).toBe("1");
  expect(new URL(objectPreview({ ...star, fov: 90 })).searchParams.get("SIZE")).toBe("20");
});
