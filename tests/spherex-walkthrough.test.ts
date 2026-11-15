import { expect, test } from "bun:test";

import { spherexSteps } from "../src/lib/sky/spherex-walkthrough";

test("SPHEREx steps identify observable actions and stable control targets", () => {
  expect(new Set(spherexSteps.map(({ id }) => id)).size).toBe(spherexSteps.length);
  for (const step of spherexSteps) {
    expect(step.id).toStartWith("spherex-");
    expect(step.title.length).toBeGreaterThan(0);
    expect(step.title.length).toBeLessThanOrEqual(64);
    expect(step.description.length).toBeGreaterThan(0);
    expect(step.description.length).toBeLessThanOrEqual(500);
    expect(step.description).toEndWith(".");
    expect(step.target).toMatch(/^\[data-walkthrough="[a-z-]+"\]$/);
    expect(step.action).toMatch(/^[a-z]+(?:-[a-z]+)+$/);
    expect(["next", "read", "continue"]).not.toContain(step.action);
    expect(
      Object.keys(step)
        .filter((key) => key !== "next")
        .sort(),
    ).toEqual(["action", "description", "id", "target", "title"]);
    if ("next" in step) expect(spherexSteps.some(({ id }) => id === step.next)).toBe(true);
  }
});

test("the cached branch rejoins viewing tools and the new-analysis path keeps submission optional", () => {
  const cached = spherexSteps.findIndex(({ id }) => id === "spherex-cached");
  const run = spherexSteps.findIndex(({ id }) => id === "spherex-run");
  const viewing = spherexSteps.findIndex(({ id }) => id === "spherex-close-regions");
  expect(spherexSteps[cached]).toMatchObject({ action: "cached-region-open", next: "spherex-close-regions" });
  expect(spherexSteps[cached + 1].action).toBe("region-new");
  expect(viewing).toBeGreaterThan(run);
  expect(spherexSteps[run + 1].id).toBe("spherex-close-regions");
  expect(spherexSteps[run]).toMatchObject({
    action: "region-submitted",
    target: '[data-walkthrough="region-run"]',
  });
  expect(spherexSteps[run].description).toContain("only if you want to submit");
  expect(spherexSteps[run].description).toContain("without starting work");
  expect(spherexSteps[cached].description).toContain("Skip This Step");
});

test("unavailable tools and scientific limitations have honest alternatives", () => {
  const text = spherexSteps.map(({ description }) => description).join(" ");
  expect(text).not.toContain("New Analysis");
  expect(text).toContain("never starts processing for you");
  expect(text).toContain("selected region center and dates");
  expect(spherexSteps.find(({ id }) => id === "spherex-view")?.target).toBe('[data-walkthrough="analysis-view"]');
  expect(text).toContain("If nothing is cached");
  expect(text).toContain("Retry Availability");
  expect(text).toContain("canceling one stops processing for everyone");
  expect(text).toContain("not independent photographs");
  expect(text).toContain("two blank channels");
  expect(text).toContain("unsuitable pairs are rejected");
  expect(text).toContain("not a confirmed detection");
  expect(text).toContain("Links do not save open panels");
  expect(spherexSteps.find(({ id }) => id === "spherex-dates")?.description).toContain("only one date");
  expect(spherexSteps.find(({ id }) => id === "spherex-timeline")?.description).toContain("no published imagery yet");
  expect(spherexSteps.at(-1)?.description).toContain("does not cancel background jobs");
});
