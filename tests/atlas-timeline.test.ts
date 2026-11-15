import { expect, test } from "bun:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { AtlasTimeline } from "../src/components/atlas-timeline";

const dates = ["2026-07-01T00:00:00Z", "2026-07-02T00:00:00Z"];
const render = (values: string[], index = 0, disabled = false) =>
  renderToStaticMarkup(createElement(AtlasTimeline, { dates: values, index, disabled, onValueCommit: () => {} }));

test.each([8, 31])(
  "the timeline represents all %i available UTC dates as labeled day-number buttons and one selection",
  (count) => {
    const values = Array.from(
      { length: count },
      (_, index) => `2026-07-${String(index + 1).padStart(2, "0")}T00:00:00Z`,
    );
    const markup = render(values, count - 1);
    for (let day = 1; day <= count; day++) expect(markup).toContain(`aria-label="Jul ${day}, 2026"`);
    expect(markup.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(markup).toContain(`data-date-index="${count - 1}" data-timeline-selected="true"`);
    expect(markup).toContain('data-slot="scroll-area-viewport"');
    expect(markup).not.toContain('data-slot="slider"');
    expect(markup).not.toContain('aria-label="Play"');
    expect(markup).not.toContain("lucide-calendar");
    expect(markup.match(/data-slot="tooltip-trigger"/g)).toHaveLength(count);
    for (let day = 1; day <= count; day++) expect(markup).toContain(`>${day}</button>`);
  },
);

test("date navigation disables endpoints, retains cumulative guidance, and hides an empty timeline", () => {
  const first = render(dates);
  expect(first).toMatch(/aria-label="Previous Observation Date"[^>]*disabled/);
  expect(first).toMatch(/aria-label="Next Observation Date"(?![^>]*disabled)/);
  expect(render(dates, 1)).toMatch(/aria-label="Next Observation Date"[^>]*disabled/);
  const single = render(dates.slice(0, 1));
  expect(single).toMatch(/aria-label="Previous Observation Date"[^>]*disabled/);
  expect(single).toMatch(/aria-label="Next Observation Date"[^>]*disabled/);
  expect(first).toContain("Each pixel shows its newest valid observation through this date.");
  expect(first).not.toContain('aria-label="Escape Region"');
  expect(first).not.toContain('aria-label="Share View"');
  expect(render([])).toBe("");
});

test("all date choices are disabled when imagery selection is unavailable", () => {
  const markup = render(dates, 0, true);
  expect(markup.match(/<button[^>]*disabled/g)).toHaveLength(dates.length + 2);
});
