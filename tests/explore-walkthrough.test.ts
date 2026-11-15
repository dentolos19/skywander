import { expect, test } from "bun:test";

import { exploreSteps } from "../src/lib/sky/explore-walkthrough";

test("exploration steps have distinct identities and one completion action each", () => {
  expect(exploreSteps.length).toBeLessThanOrEqual(12);
  expect(new Set(exploreSteps.map(({ id }) => id)).size).toBe(exploreSteps.length);
  for (const step of exploreSteps) {
    expect(step.id).toStartWith("explore-");
    expect(step.title.length).toBeGreaterThan(0);
    expect(step.title.length).toBeLessThanOrEqual(64);
    expect(step.description.length).toBeGreaterThan(0);
    expect(step.description.length).toBeLessThanOrEqual(500);
    expect(step.target).toMatch(/^\[data-walkthrough="[a-z-]+"\]$/);
    expect(typeof step.action).toBe("string");
    expect(step.action).toMatch(/^[a-z]+(?:-[a-z]+)*$/);
  }
});

test("exploration actions open tools before requiring their controls", () => {
  const actions: readonly string[] = exploreSteps.map(({ action }) => action);
  for (const [before, after] of [
    ["search", "library-open"],
    ["library-open", "library-category"],
    ["library-category", "library-select"],
    ["layers-open", "labels-change"],
    ["labels-change", "projection-change"],
    ["identify-open", "identify-position"],
  ]) {
    expect(actions.indexOf(before)).toBeGreaterThanOrEqual(0);
    expect(actions.indexOf(after)).toBeGreaterThan(actions.indexOf(before));
  }
  expect(exploreSteps.find(({ action }) => action === "projection-change")?.target).toBe('[data-walkthrough="menu"]');
  expect(exploreSteps.find(({ action }) => action === "share")?.target).toBe('[data-walkthrough="menu"]');
  expect(actions[0]).toBe("reset");
  expect(actions.at(-1)).toBe("switch-spherex");
});

test("exploration guidance explains reference imagery and sharing limits before the analysis handoff", () => {
  const text = exploreSteps.map(({ description }) => description).join(" ");
  expect(text).toContain("not a live telescope view");
  expect(text).toContain("not a SPHEREx observation");
  expect(text).toContain("not saved in the link");
  expect(exploreSteps.at(-1)).toMatchObject({
    target: '[data-walkthrough="spherex-mode"]',
    action: "switch-spherex",
  });
  expect(exploreSteps.at(-1)?.description).toContain("does not start processing jobs");
});
