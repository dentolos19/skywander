import { expect, test } from "bun:test";

const { CONSTELLATION_LINES } = await import("../src/lib/atlas/constellations");
const { ATLAS_LABELS } = await import("../src/lib/atlas/labels");

const allPaths = Object.values(CONSTELLATION_LINES).flat();
const angularDistanceDegrees = ([raA, decA]: readonly [number, number], [raB, decB]: readonly [number, number]) => {
  const raDifference = Math.abs(((raA - raB + 540) % 360) - 180);
  return Math.hypot(raDifference * Math.cos((decA * Math.PI) / 180), decA - decB);
};

test("contains constellation polylines for all 88 IAU identifiers", () => {
  expect(Object.keys(CONSTELLATION_LINES)).toHaveLength(88);
  expect(allPaths).toHaveLength(150);
  expect(allPaths.every((path) => path.length >= 2)).toBe(true);
});

test("keeps coordinates finite and converts longitude into right ascension ranges", () => {
  for (const path of allPaths) {
    for (const [ra, dec] of path) {
      expect(Number.isFinite(ra)).toBe(true);
      expect(Number.isFinite(dec)).toBe(true);
      expect(ra).toBeGreaterThanOrEqual(0);
      expect(ra).toBeLessThan(360);
      expect(dec).toBeGreaterThanOrEqual(-90);
      expect(dec).toBeLessThanOrEqual(90);
    }
  }
});

test("Orion line endpoints meet the named-star catalog within 0.1 degrees", () => {
  const knownStars = ATLAS_LABELS.stars.map(([name, ra, dec]) => ({ name, point: [ra, dec] as const }));
  const endpoints = CONSTELLATION_LINES.Ori.flatMap((path) => [path[0], path.at(-1)].filter((point) => point !== undefined));
  const joinedStars = knownStars.filter(({ point }) =>
    endpoints.some((endpoint) => angularDistanceDegrees(endpoint, point) <= 0.1),
  );

  expect(joinedStars.map(({ name }) => name)).toEqual(expect.arrayContaining(["Rigel", "Saiph", "Alnitak", "Mintaka"]));
});

test("preserves an RA wrap-crossing segment as adjacent vertices", () => {
  const crossing = CONSTELLATION_LINES.Cen[0];
  expect(crossing.slice(0, 2)).toEqual([
    [170.2517, -54.491],
    [182.0896, -50.7224],
  ]);
});
