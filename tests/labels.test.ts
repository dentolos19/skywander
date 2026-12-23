import { expect, test } from "bun:test";

const { labelObject, LABEL_LAYERS, SKY_LABELS, typeColor } = await import("../src/lib/sky/labels");

const allLabels = Object.entries(SKY_LABELS).flatMap(([kind, labels]) =>
  labels.map(([name, ra, dec, magnitude]) => ({ kind, name, ra, dec, magnitude })),
);

test("provides independently toggleable sky label categories", () => {
  expect(LABEL_LAYERS).toEqual([
    { id: "stars", name: "Stars", color: "#e2e8f0" },
    { id: "galaxies", name: "Galaxies", color: "#93c5fd" },
    { id: "nebulae", name: "Nebulae", color: "#7dd3fc" },
    { id: "clusters", name: "Star Clusters", color: "#fde68a" },
    { id: "remnants", name: "Supernova Remnants", color: "#fda4af" },
    { id: "asterisms", name: "Asterisms", color: "#a7f3d0" },
    { id: "clouds", name: "Star Clouds", color: "#cbd5e1" },
    { id: "doubles", name: "Double Stars", color: "#fdba74" },
    { id: "constellations", name: "Constellations", color: "#c4b5fd" },
  ]);
  expect(SKY_LABELS.stars).toHaveLength(493);
  expect(SKY_LABELS.galaxies).toHaveLength(42);
  expect(SKY_LABELS.nebulae).toHaveLength(13);
  expect(SKY_LABELS.clusters).toHaveLength(70);
  expect(SKY_LABELS.remnants).toHaveLength(1);
  expect(SKY_LABELS.asterisms).toHaveLength(2);
  expect(SKY_LABELS.clouds).toHaveLength(1);
  expect(SKY_LABELS.doubles).toHaveLength(1);
  expect(SKY_LABELS.constellations).toHaveLength(89);
});

test("keeps all label coordinates and magnitudes finite and in celestial ranges", () => {
  for (const { ra, dec, magnitude } of allLabels) {
    expect(Number.isFinite(ra)).toBe(true);
    expect(Number.isFinite(dec)).toBe(true);
    expect(Number.isFinite(magnitude)).toBe(true);
    expect(ra).toBeGreaterThanOrEqual(0);
    expect(ra).toBeLessThan(360);
    expect(dec).toBeGreaterThanOrEqual(-90);
    expect(dec).toBeLessThanOrEqual(90);
  }
});

test("includes recognizable bright named stars", () => {
  const starNames = new Set(SKY_LABELS.stars.map(([name]) => name));
  for (const name of ["Sirius", "Rigel", "Polaris"]) expect(starNames.has(name)).toBe(true);
  expect(SKY_LABELS.stars.every(([, , , magnitude]) => magnitude <= 6)).toBe(true);
});

test("includes all Messier objects once and named Magellanic Clouds", () => {
  const objectNames = allLabels
    .filter(({ kind }) => kind !== "stars" && kind !== "constellations")
    .map(({ name }) => name);
  const messierIds = objectNames.flatMap((name) => name.match(/(?: · )?(M\d+)$/)?.[1] ?? []);
  expect(messierIds).toHaveLength(110);
  expect(new Set(messierIds).size).toBe(110);

  for (const label of [
    "Andromeda Galaxy · M31",
    "Orion Nebula · M42",
    "Pleiades · M45",
    "Large Magellanic Cloud · PGC 17223",
    "Small Magellanic Cloud · NGC 292",
  ]) {
    expect(objectNames).toContain(label);
  }
});

test("includes label points for the 88 IAU constellations, including both Serpens regions", () => {
  const names = SKY_LABELS.constellations.map(([name]) => name);
  const officialNames = new Set(names.map((name) => (name.startsWith("Serpens ") ? "Serpens" : name)));
  expect(names).toHaveLength(89);
  expect(officialNames).toHaveLength(88);
  expect(names).toContain("Serpens Caput");
  expect(names).toContain("Serpens Cauda");
});

test("separates galaxies from nebulae and clusters without duplicate objects", () => {
  const galaxies = SKY_LABELS.galaxies.map(([name]) => name);
  const other = allLabels
    .filter(({ kind }) => !["stars", "galaxies", "constellations"].includes(kind))
    .map(({ name }) => name);
  for (const id of ["M31", "M33", "M82", "M87", "PGC 17223", "NGC 292"])
    expect(galaxies.some((name) => name.endsWith(id))).toBe(true);
  for (const id of ["M42", "M45", "M1", "M13"]) expect(other.some((name) => name.endsWith(id))).toBe(true);
  expect(new Set([...galaxies, ...other]).size).toBe(130);
});

test("classifies objects by catalog type rather than words in their names", () => {
  for (const [kind, id, type] of [
    ["nebulae", "M42", "Nebula"],
    ["clusters", "M45", "Star Cluster"],
    ["clusters", "M13", "Star Cluster"],
    ["clusters", "NGC 6231", "Star Cluster"],
    ["clusters", "NGC 2244", "Star Cluster"],
    ["remnants", "M1", "Supernova Remnant"],
    ["asterisms", "M73", "Asterism"],
    ["asterisms", "Cr 399", "Asterism"],
    ["clouds", "M24", "Star Cloud"],
    ["doubles", "M40", "Double Star"],
  ] as const) {
    const index = SKY_LABELS[kind].findIndex(([name]) => name.endsWith(` · ${id}`) || name === id);
    expect(index).toBeGreaterThanOrEqual(0);
    expect(labelObject(kind, index).type).toBe(type);
  }
});

test("colors object types to match their map labels", () => {
  expect(typeColor("Galaxy")).toBe("#93c5fd");
  expect(typeColor("Constellation")).toBe("#c4b5fd");
  expect(typeColor("Quasar")).toBeUndefined();
  expect(typeColor()).toBeUndefined();
});
