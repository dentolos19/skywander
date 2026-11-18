import { expect, test } from "bun:test";

import { exploreLessons } from "../src/lib/sky/explore-walkthrough";
import { spherexLessons } from "../src/lib/sky/spherex-walkthrough";
import { resolveStep } from "../src/lib/sky/walkthrough";

const selector = /^\[data-walkthrough="[a-z-]+"\](?:\[aria-pressed="true"\])?$/;

for (const [mode, lessons] of [
  ["explore", exploreLessons],
  ["spherex", spherexLessons],
] as const) {
  test(`${mode} lessons stay short, plain, and tied to real controls`, () => {
    expect(lessons.length).toBeLessThanOrEqual(7);
    expect(new Set(lessons.map(({ id }) => id)).size).toBe(lessons.length);
    for (const lesson of lessons) {
      expect(lesson.id).toStartWith(`${mode}-`);
      expect(lesson.complete.length).toBeGreaterThan(0);
      expect(lesson.unavailable).toEndWith(".");
      expect(lesson.steps.length).toBeLessThanOrEqual(4);
      for (const step of lesson.steps) {
        expect(step.title.length).toBeLessThanOrEqual(32);
        expect(step.text.length).toBeLessThanOrEqual(130);
        expect(step.text).toEndWith(".");
        for (const value of [
          step.target,
          "ready" in step ? step.ready : undefined,
          "unless" in step ? step.unless : undefined,
        ])
          if (value) expect(value).toMatch(selector);
      }
    }
  });
}

test("the guide follows what is on screen", () => {
  const library = exploreLessons.find(({ id }) => id === "explore-library")!;
  const show =
    (...visible: string[]) =>
    (value: string) =>
      visible.some((name) => value.includes(`"${name}"`));
  expect(resolveStep(library.steps, show("library"))).toBe(0);
  expect(resolveStep(library.steps, show("library", "library-objects"))).toBe(1);
  expect(resolveStep(library.steps, show())).toBe(-1);

  const identify = exploreLessons.find(({ id }) => id === "explore-identify")!;
  const pressed = (value: string) => value !== '[data-walkthrough="identify"][aria-pressed="true"]';
  expect(resolveStep(identify.steps, pressed)).toBe(0);
  expect(resolveStep(identify.steps, () => true)).toBe(1);

  const timeline = spherexLessons.find(({ id }) => id === "spherex-timeline")!;
  expect(resolveStep(timeline.steps, show("timeline", "regions-close"))).toBe(0);
  expect(resolveStep(timeline.steps, show("timeline"))).toBe(1);

  const region = spherexLessons.find(({ id }) => id === "spherex-region")!;
  expect(resolveStep(region.steps, show("regions"))).toBe(0);
  expect(resolveStep(region.steps, show("regions", "regions-list"))).toBe(1);
  expect(resolveStep(region.steps, show("regions", "regions-list", "cached-region"))).toBe(2);
  expect(resolveStep(region.steps, show("regions", "regions-list", "region-run"))).toBe(3);
});

test("SPHEREx guidance never implies automatic processing or confirmed discoveries", () => {
  const region = spherexLessons[0];
  expect(region.complete).toEqual(["cached-region-open", "region-submitted"]);
  expect(region.steps.find(({ target }) => target.includes("cached-region"))?.text).toContain(
    "Nothing new is processed",
  );
  expect(region.steps.at(-1)?.text).toContain("only do it if you want to");
  expect(spherexLessons.find(({ id }) => id === "spherex-candidates")?.steps.at(-1)?.text).toContain(
    "not confirmed discoveries",
  );
  expect(exploreLessons.at(-1)?.complete).toEqual(["switch-spherex"]);
});
