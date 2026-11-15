import { expect, test } from "bun:test";

import {
  rememberWalkthrough,
  sawWalkthrough,
  WALKTHROUGH_KEY,
  walkthroughBox,
  walkthroughNext,
} from "../src/lib/sky/walkthrough";

test("the invitation remembers an explicit choice and tolerates blocked storage", () => {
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

test("only the instructed action advances, with a cached branch and a final exit", () => {
  const steps = [
    { id: "cached", action: "cached-region-open", title: "Cached", description: "Open a cached region.", next: "view" },
    { id: "new", action: "analysis-submitted", title: "New", description: "Explicitly submit a new request." },
    { id: "view", action: "view-open", title: "View", description: "Open View." },
  ];
  expect(walkthroughNext(steps, 0, "analysis-open")).toBe(0);
  expect(walkthroughNext(steps, 0, "cached-region-open")).toBe(2);
  expect(walkthroughNext(steps, 1, "analysis-submitted")).toBe(2);
  expect(walkthroughNext(steps, 2, "view-open")).toBe(3);
  expect(walkthroughNext(steps, 3, "view-open")).toBe(3);
});
