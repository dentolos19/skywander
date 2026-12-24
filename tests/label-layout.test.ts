import { expect, mock, test } from "bun:test";

const { labelAt, labelLayout } = await import("../src/lib/sky/label-layout");
const { LABEL_KINDS } = await import("../src/lib/sky/map");
const { SKY_LABELS } = await import("../src/lib/sky/labels");

const viewAt = (point: [number, number] | null, size: [number, number] = [200, 160], fov = 0.5) => ({
  world2pix: mock(() => point),
  getFov: (): [number, number] => [fov, fov],
  getSize: () => size,
});

test("prioritizes constellation and deep-sky names over nearby stars", () => {
  const view = viewAt([80, 80]);
  const { visible } = labelLayout(view, [...LABEL_KINDS], () => 30);

  expect(visible.stars.has(0)).toBe(false);
  expect(visible.stars.has(1)).toBe(false);
  expect(visible.galaxies.has(0)).toBe(false);
  expect(visible.nebulae.has(0)).toBe(false);
  expect(visible.constellations.has(0)).toBe(true);
  expect(view.world2pix).toHaveBeenCalled();
});

test("hidden categories do not reserve collision boxes", () => {
  const { visible } = labelLayout(viewAt([80, 80]), ["nebulae"], () => 20);

  expect(visible.stars.size).toBe(0);
  expect(visible.galaxies.size).toBe(0);
  expect(visible.nebulae.has(0)).toBe(true);
  expect(visible.constellations.size).toBe(0);
});

test("culls off-projection, non-finite, and out-of-viewport labels", () => {
  const southern = SKY_LABELS.constellations.find(([, , dec]) => dec < 0);
  expect(southern).toBeDefined();
  if (!southern) throw new Error("Expected a southern constellation.");
  const [name, ra, dec] = southern;
  const view = {
    world2pix: mock((candidateRa: number, candidateDec: number): [number, number] | null => {
      if (candidateRa !== ra || candidateDec !== dec) return null;
      return [80, 80];
    }),
    getFov: (): [number, number] => [0.5, 0.5],
    getSize: (): [number, number] => [200, 160],
  };
  const { visible } = labelLayout(view, ["constellations"], () => 20);
  const index = SKY_LABELS.constellations.findIndex((label) => label[0] === name);
  expect(visible.constellations.has(index)).toBe(true);

  view.world2pix.mockReturnValue([Number.NaN, 80]);
  expect(labelLayout(view, ["constellations"], () => 20).visible.constellations.size).toBe(0);
  view.world2pix.mockReturnValue([-1, 80]);
  expect(labelLayout(view, ["constellations"], () => 20).visible.constellations.size).toBe(0);
  view.world2pix.mockImplementation(() => {
    throw new TypeError("off projection");
  });
  expect(labelLayout(view, ["constellations"], () => 20).visible.constellations.size).toBe(0);
  view.world2pix.mockImplementation(() => {
    throw new Error("projection failure");
  });
  expect(() => labelLayout(view, ["constellations"], () => 20)).toThrow("projection failure");
});

test("returns empty layers for invalid view sizes or no selected kinds", () => {
  const { visible } = labelLayout(viewAt([80, 80], [0, 160]), [...LABEL_KINDS], () => 20);
  expect(Object.keys(visible)).toEqual([...LABEL_KINDS]);
  expect(Object.values(visible).every((set) => set.size === 0)).toBe(true);
  expect(labelLayout(viewAt([80, 80]), [], () => 20).visible.stars.size).toBe(0);
});

test("hit-tests the entire visible text and excludes hidden or collided labels", () => {
  const { targets } = labelLayout(viewAt([80, 80]), ["stars", "galaxies"], () => 80);
  expect(targets).toHaveLength(1);
  expect(labelAt(targets, 150, 72)).toMatchObject({ kind: "galaxies", index: 0 });
  expect(labelAt(targets, 80, 80)).toMatchObject({ kind: "galaxies", index: 0 });
  expect(labelAt(targets, 174, 72)).toBeUndefined();
  expect(labelAt(targets, 150, 88)).toBeUndefined();
  expect(labelAt(targets, Number.NaN, 72)).toBeUndefined();
  expect(labelAt(labelLayout(viewAt([80, 80]), [], () => 80).targets, 150, 72)).toBeUndefined();
});

test("each deep-sky category renders and hit-tests independently", () => {
  for (const kind of LABEL_KINDS.filter((kind) => kind !== "stars" && kind !== "constellations")) {
    const { targets, visible } = labelLayout(viewAt([80, 80]), [kind], () => 40);
    expect(targets).toHaveLength(1);
    expect(labelAt(targets, 100, 72)).toMatchObject({ kind, index: 0 });
    for (const candidate of LABEL_KINDS) expect(visible[candidate].size).toBe(candidate === kind ? 1 : 0);
  }
});

test("Identify finds the correct Markeb near its star position without relying on visible labels", async () => {
  const { nearbyObject } = await import("../src/lib/sky/label-layout");
  const view = {
    world2pix: (ra: number, dec: number): [number, number] | null => {
      if (ra === 140.5284 && dec === -55.0107) return [100, 100];
      if (ra === 138.9378 && dec === -37.4131) return [130, 100];
      return null;
    },
  };
  expect(nearbyObject(view, 108, 106)).toEqual({ name: "Markeb", ra: 140.5284, dec: -55.0107, type: "Star" });
  expect(nearbyObject(view, 128, 100)).toMatchObject({ ra: 138.9378, dec: -37.4131 });
  expect(nearbyObject(view, 100, 116)).toBeUndefined();
  expect(
    nearbyObject(
      {
        world2pix: () => {
          throw new TypeError("off projection");
        },
      },
      100,
      100,
    ),
  ).toBeUndefined();
});

// A 1440px wide view of `fov` degrees with every name in its own place, so only the zoom decides what shows.
const namesAt = (fov: number, width = 1440) => {
  let place = 0;
  const { visible } = labelLayout(
    {
      world2pix: () => [(place++ % 40) * 1000 + 100, Math.floor(place / 40) * 200 + 100],
      getFov: () => [(fov / width) * 100_000, 0],
      getSize: () => [100_000, 100_000],
    },
    [...LABEL_KINDS],
    () => 40,
  );
  return LABEL_KINDS.flatMap((kind) => [...visible[kind]].map((index) => SKY_LABELS[kind][index][0]));
};

test("names appear as the view closes in, and none is lost on the way", () => {
  const views = [360, 150, 60, 30, 14.4, 8, 3.6].map((fov) => new Set(namesAt(fov)));
  for (const [index, names] of views.entries())
    if (index > 0) expect([...views[index - 1]].filter((name) => !names.has(name))).toEqual([]);
  expect(views[0].size).toBeLessThan(35);
  for (const name of ["Orion", "Ursa Major", "Sirius", "Andromeda Galaxy · M31"]) expect(views[0]).toContain(name);
  for (const name of ["Camelopardalis", "Rigel", "Whirlpool · M51"]) expect(views[0]).not.toContain(name);
  expect(views.at(-1)).toEqual(new Set(LABEL_KINDS.flatMap((kind) => SKY_LABELS[kind].map(([name]) => name))));
  // The same closeness shows the same names on a phone.
  expect(namesAt(3.9, 390)).toEqual(namesAt(14.4));
});

test("names keep clear of the controls over the map", () => {
  const under = [{ bottom: 90, left: 0, right: 120, top: 60 }];
  expect(labelLayout(viewAt([80, 80]), ["galaxies"], () => 40, under).targets).toHaveLength(0);
  expect(labelLayout(viewAt([80, 130]), ["galaxies"], () => 40, under).targets).toHaveLength(1);
});

test("a view with few names borrows the next ones, but never more than it needs and never far too early", async () => {
  const { labelGoal } = await import("../src/lib/sky/label-layout");
  // The Virgo cluster at 12 degrees across: many galaxies, none of them close enough to be named by zoom alone.
  const at = (size: [number, number], fov: number) => ({
    getFov: (): [number, number] => [fov, (fov * size[1]) / size[0]],
    getSize: () => size,
    world2pix: (ra: number, dec: number): [number, number] => [
      size[0] / 2 - ((ra - 187) * size[0]) / fov,
      size[1] / 2 - ((dec - 12) * size[0]) / fov,
    ],
  });
  for (const size of [
    [1440, 900],
    [390, 844],
  ] as [number, number][]) {
    const { targets } = labelLayout(at(size, 12), [...LABEL_KINDS], () => 60);
    expect(targets.length).toBe(labelGoal(...size));
    expect(labelLayout(at(size, 12), ["doubles"], () => 60).targets).toHaveLength(0);
  }
  // Far out, the same galaxies stay unnamed.
  const wide = labelLayout(at([1440, 900], 90), ["galaxies"], () => 60);
  expect(wide.targets.every(({ index }) => !SKY_LABELS.galaxies[index][0].endsWith("M89"))).toBe(true);
});

test("names keep a gap from the controls", () => {
  const near = { bottom: 40, left: 0, right: 200, top: 0 };
  expect(labelLayout(viewAt([80, 58]), ["galaxies"], () => 40, [near]).targets).toHaveLength(0);
  expect(labelLayout(viewAt([80, 80]), ["galaxies"], () => 40, [near]).targets).toHaveLength(1);
});
