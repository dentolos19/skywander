import { expect, test } from "bun:test";

const { atlasSuggestions } = await import("../src/lib/atlas/suggestions");
const { CONSTELLATIONS } = await import("../src/lib/atlas/constellations");

test("finds stars, galaxies, and other celestial objects by partial names", () => {
  expect(atlasSuggestions("siri")[0]).toMatchObject({ name: "Sirius", type: "Star", ra: 101.2872 });
  expect(atlasSuggestions("andromeda").map(({ type }) => type)).toEqual(["Constellation", "Galaxy"]);
  expect(atlasSuggestions("Orion").map(({ type }) => type)).toEqual(["Constellation", "Nebula"]);
  expect(atlasSuggestions("pleiades")[0]).toMatchObject({ name: "Pleiades · M45", type: "Star Cluster" });
  expect(atlasSuggestions("whirlpool")[0]).toMatchObject({ name: "Whirlpool · M51", type: "Galaxy" });
});

test("matches catalog aliases and normalizes case, accents, and identifier spacing", () => {
  const galaxy = atlasSuggestions("M31")[0];
  expect(galaxy).toMatchObject({ name: "Andromeda Galaxy · M31", type: "Galaxy" });
  for (const query of [" m 31 ", "NGC 224", "ngc224"]) expect(atlasSuggestions(query)[0]).toEqual(galaxy);
  expect(atlasSuggestions("sIRIUS")[0].name).toBe("Sirius");
  expect(atlasSuggestions("Bootes")[0]).toMatchObject({ name: "Boötes", type: "Constellation" });
  expect(atlasSuggestions("Serpens Cauda")[0].name).toBe("Serpens");
  expect(atlasSuggestions("Corona Austrina")[0].name).toBe("Corona Australis");
});

test("includes each constellation and abbreviation with its figure framing", () => {
  for (const [name, abbreviation, ra, dec, fov] of CONSTELLATIONS) {
    const expected = { name, ra, dec, fov, type: "Constellation" };
    expect(atlasSuggestions(name)[0]).toEqual(expected);
    expect(atlasSuggestions(abbreviation)).toContainEqual(expected);
  }
  expect(
    atlasSuggestions("Men")
      .slice(0, 2)
      .map(({ type }) => type),
  ).toEqual(["Star", "Constellation"]);
});

test("ranks exact catalog IDs before prefixes and bounds ambiguous suggestions", () => {
  expect(atlasSuggestions("M1")[0].name).toBe("Crab Nebula · M1");
  expect(atlasSuggestions("M1")).toHaveLength(8);
  expect(atlasSuggestions("M1", Infinity).length).toBeGreaterThan(8);
  expect(new Set(atlasSuggestions("M1").map(({ name }) => name)).size).toBe(8);
  for (const query of ["", "   ", "...", "Unknown Object 123456"]) expect(atlasSuggestions(query)).toEqual([]);
});

test("suggestions use the same categories as the map layers", () => {
  for (const [query, type] of [
    ["M42", "Nebula"],
    ["M13", "Star Cluster"],
    ["M1", "Supernova Remnant"],
    ["M73", "Asterism"],
    ["Coathanger", "Asterism"],
    ["M24", "Star Cloud"],
    ["M40", "Double Star"],
  ])
    expect(atlasSuggestions(query)[0].type).toBe(type);
});
