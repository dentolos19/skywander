import { expect, test } from "bun:test";

import {
  rememberWalkthrough,
  sawWalkthrough,
  WALKTHROUGH_KEY,
  walkthroughBox,
  walkthroughPlacement,
} from "../src/lib/sky/walkthrough";

test("each mode's first-visit card remembers being closed and tolerates blocked storage", () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
  expect(sawWalkthrough(storage)).toBe(false);
  rememberWalkthrough(storage);
  expect(values.get(WALKTHROUGH_KEY)).toBe("seen");
  expect(sawWalkthrough(storage)).toBe(true);
  expect(sawWalkthrough(storage, "spherex")).toBe(false);
  rememberWalkthrough(storage, "spherex");
  expect(sawWalkthrough(storage, "spherex")).toBe(true);
  const blocked = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
  };
  expect(sawWalkthrough(blocked)).toBe(false);
  expect(() => rememberWalkthrough(blocked)).not.toThrow();
});

test("spotlights ignore hidden controls and stay inside the viewport", () => {
  const rect = (left: number, top: number, width: number, height: number) =>
    ({ left, top, width, height, right: left + width, bottom: top + height }) as DOMRect;
  expect(walkthroughBox(rect(0, 0, 0, 0), 390, 844)).toBeNull();
  expect(walkthroughBox(rect(0, 900, 50, 40), 390, 844)).toBeNull();
  expect(walkthroughBox(rect(-15, 800, 100, 60), 390, 844)).toEqual({
    left: 4,
    top: 795,
    width: 86,
    height: 45,
    above: true,
    onLeft: false,
  });
  expect(walkthroughBox(rect(900, 50, 200, 40), 1280, 720)?.onLeft).toBe(true);
});

test("the guide card sits beside its control and keeps tall forms visible", () => {
  const box = (left: number, top: number, width: number, height: number) => ({
    left,
    top,
    width,
    height,
    above: false,
    onLeft: false,
  });
  // A bottom-right Reset button gets the card directly above it, right-aligned.
  expect(walkthroughPlacement(box(1840, 1050, 50, 50), 2000, 1120, 300)).toEqual({
    left: 1590,
    bottom: 82,
    width: 300,
    maxHeight: 1022,
  });
  // A top-left search box gets the card directly below it, left-aligned.
  expect(walkthroughPlacement(box(10, 10, 300, 40), 1280, 720, 300)).toMatchObject({ left: 16, top: 62 });
  // A tall form gets the card at its side, narrowed to fit, so its fields stay visible.
  expect(walkthroughPlacement(box(27, 400, 554, 520), 905, 993, 320)).toMatchObject({ left: 593, width: 296 });
  // The whole sky is too large to sit beside.
  expect(walkthroughPlacement(box(4, 4, 1272, 712), 1280, 720, 300)).toBeNull();
});
