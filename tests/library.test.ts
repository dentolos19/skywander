import { expect, test } from "bun:test";

import { CONSTELLATION_LINES, CONSTELLATIONS } from "../src/lib/sky/constellations";
import { constellationFigure, FIGURE } from "../src/lib/sky/figure";
import { LABEL_LAYERS, SKY_LABELS } from "../src/lib/sky/labels";
import { nearbyObjects, objectPreview, previewSources, SKY_HIGHLIGHTS, SKY_LIBRARY } from "../src/lib/sky/library";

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
  expect(objectPreview(star)).toBe(`/api/sky/previews/v2/${star.ra}_${star.dec}_2.jpg`);
  const url = new URL(previewSources(star).red);
  expect(url.origin).toBe("https://skyview.gsfc.nasa.gov");
  expect(url.searchParams.get("position")).toBe(`${star.ra},${star.dec}`);
  expect(url.searchParams.get("survey")).toBe("DSS2 Red");
  expect(url.searchParams.get("size")).toBe(`2,${2 / 1.5}`);
  expect(url.searchParams.get("pixels")).toBe("480,320");
  expect(url.searchParams.get("Return")).toBe("jpeg");
  const color = new URL(previewSources(star).color);
  expect(color.origin).toBe("https://alasky.cds.unistra.fr");
  expect(Object.fromEntries(color.searchParams)).toMatchObject({
    hips: "CDS/P/DSS2/color",
    ra: String(star.ra),
    dec: String(star.dec),
    fov: "2",
    width: "480",
    height: "320",
  });
  expect(new URL(previewSources({ ...star, type: "Galaxy" }).red).searchParams.get("size")).toBe(`1,${1 / 1.5}`);
  expect(new URL(previewSources({ ...star, fov: 90 }).red).searchParams.get("size")).toBe(`20,${20 / 1.5}`);
  for (const [id, width] of [
    ["PGC 17223", 12],
    ["NGC 292", 7],
    ["M31", 4.5],
    ["M33", 1.5],
    ["M42", 3.5],
    ["M45", 2.6],
    ["M8", 3],
  ] as const) {
    const object = SKY_LIBRARY[0].objects.find(({ name }) => name.endsWith(` · ${id}`))!;
    expect(new URL(previewSources(object).red).searchParams.get("size")).toBe(`${width},${width / 1.5}`);
  }
});

test("suggested places to start are catalog objects with something to see", () => {
  expect(SKY_HIGHLIGHTS.map(({ name }) => name)).toEqual([
    "Andromeda Galaxy · M31",
    "Orion Nebula · M42",
    "Pleiades · M45",
    "Lagoon Nebula · M8",
    "Orion",
    "Sirius",
  ]);
  for (const object of SKY_HIGHLIGHTS) expect(SKY_LIBRARY[0].objects).toContain(object);
});

test("every constellation draws inside its card with east to the left", () => {
  for (const [name] of CONSTELLATIONS) {
    const figure = constellationFigure(name)!;
    expect(figure.stars.length).toBeGreaterThan(1);
    for (const [x, y] of figure.stars) {
      expect(x >= 40 && x <= FIGURE.width - 40).toBe(true);
      expect(y >= 40 && y <= FIGURE.height - 40).toBe(true);
    }
  }
  const [betelgeuse, rigel] = [
    [88.79, 7.41],
    [78.63, -8.2],
  ];
  const { lines } = constellationFigure("Orion")!;
  const nearest = ([ra, dec]: number[]) => {
    const points = CONSTELLATION_LINES.Ori.flat();
    const index = points.findIndex(([a, b]) => Math.hypot(a - ra, b - dec) < 0.2);
    return lines.flat()[index];
  };
  expect(nearest(betelgeuse)[0]).toBeLessThan(nearest(rigel)[0]);
  expect(nearest(betelgeuse)[1]).toBeLessThan(nearest(rigel)[1]);
  expect(constellationFigure("Not A Constellation")).toBeNull();
});

test("nearby objects lead somewhere new, closest first", () => {
  const nebula = SKY_LIBRARY[0].objects.find(({ name }) => name === "Orion Nebula · M42")!;
  const nearby = nearbyObjects(nebula);
  expect(nearby).toHaveLength(3);
  // M43 is part of the same cloud, so going there would not change the view.
  expect(nearby.map(({ object }) => object.name).join()).not.toContain("M43");
  expect(nearby.every(({ degrees }) => degrees >= 1)).toBe(true);
  expect(nearby.map(({ degrees }) => degrees)).toEqual(nearby.map(({ degrees }) => degrees).sort((a, b) => a - b));
  // Distance is measured on the sky, so neighbors are found across right ascension 0 and around the poles.
  const across = nearbyObjects({ name: "Edge", ra: 359.9, dec: 60 }, 1)[0];
  const other = nearbyObjects({ name: "Edge", ra: 0.1, dec: 60 }, 1)[0];
  expect(across.object).toEqual(other.object);
  expect(Math.abs(across.degrees - other.degrees)).toBeLessThan(0.2);
});
