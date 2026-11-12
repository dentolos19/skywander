import { expect, test } from "bun:test";

import { CONSTELLATIONS } from "../src/lib/atlas/constellations";
import { ATLAS_LABELS, LABEL_LAYERS } from "../src/lib/atlas/labels";
import { ATLAS_LIBRARY, objectPreview } from "../src/lib/atlas/library";

test("library follows catalog categories and uses constellation framing", () => {
  expect(ATLAS_LIBRARY.map(({ id }) => id)).toEqual(LABEL_LAYERS.map(({ id }) => id));
  for (const { id, objects } of ATLAS_LIBRARY) {
    expect(objects).toHaveLength(id === "constellations" ? 88 : ATLAS_LABELS[id].length);
  }
  const [name, , ra, dec, fov] = CONSTELLATIONS[0];
  expect(ATLAS_LIBRARY.find(({ id }) => id === "constellations")?.objects[0]).toEqual({
    name,
    ra,
    dec,
    fov,
    type: "Constellation",
  });
});

test("preview URLs use catalog coordinates and bounded fields", () => {
  const star = ATLAS_LIBRARY.find(({ id }) => id === "stars")!.objects[0];
  const url = new URL(objectPreview(star));
  expect(url.origin).toBe("https://gsss.stsci.edu");
  expect(url.searchParams.get("POS")).toBe(`${star.ra},${star.dec}`);
  expect(url.searchParams.get("SIZE")).toBe("0.2");
  expect(url.searchParams.get("ISIZE")).toBe("320");
  expect(new URL(objectPreview({ ...star, type: "Galaxy" })).searchParams.get("SIZE")).toBe("1");
  expect(new URL(objectPreview({ ...star, fov: 90 })).searchParams.get("SIZE")).toBe("20");
});
