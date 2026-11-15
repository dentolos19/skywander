import { expect, test } from "bun:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { AtlasTimeline } from "../src/components/atlas-timeline";

test("a focused region without dates retains exit and sharing without a broken slider", () => {
  const markup = renderToStaticMarkup(
    createElement(AtlasTimeline, {
      dates: [],
      index: 0,
      onEscape: () => {},
      onShare: () => {},
      onValueChange: () => {},
      onValueCommit: () => {},
    }),
  );
  expect(markup).toContain('aria-label="Escape Region"');
  expect(markup).toContain('aria-label="Share View"');
  expect(markup).not.toContain('data-slot="slider"');
  expect(markup).not.toContain('aria-label="Date Playback"');
});

test.each([8, 31])("the timeline labels all %i available dates and keeps markers in the slider", (count) => {
  const dates = Array.from({ length: count }, (_, index) => `2026-07-${String(index + 1).padStart(2, "0")}T00:00:00Z`);
  const markup = renderToStaticMarkup(
    createElement(AtlasTimeline, {
      dates,
      index: count - 1,
      onEscape: () => {},
      onShare: () => {},
      onValueChange: () => {},
      onValueCommit: () => {},
    }),
  );

  for (let day = 1; day <= count; day++) {
    expect(markup).toContain(`title="Jul ${day}, 2026">Jul ${day}</span>`);
  }
  expect(markup).toContain(`aria-valuetext="Jul ${count}, 2026"`);

  const slider = markup.slice(markup.indexOf('data-slot="slider"'), markup.indexOf('data-slot="slider-thumb"'));
  expect(slider.match(/title="Jul \d+, 2026"><\/span>/g)).toHaveLength(count);
  expect(slider).not.toContain("<button");
});

test("playback needs multiple dates, stays below the track, and announces cumulative imagery", () => {
  const render = (dates: string[]) =>
    renderToStaticMarkup(
      createElement(AtlasTimeline, {
        dates,
        index: 0,
        onEscape: () => {},
        onShare: () => {},
        onValueChange: () => {},
        onValueCommit: () => {},
      }),
    );
  const first = "2026-07-01T00:00:00Z";
  expect(render([first])).toMatch(/<button[^>]*aria-pressed="false"[^>]*disabled[^>]*>[\s\S]*?Play<\/button>/);
  const multiple = render([first, "2026-07-02T00:00:00Z"]);
  expect(multiple).toContain(">Play</button>");
  expect(multiple.indexOf('aria-label="Date Playback"')).toBeGreaterThan(multiple.indexOf('data-slot="slider"'));
  expect(multiple).toMatch(/<p class="sr-only"[^>]*>[\s\S]*?Each pixel shows its newest valid observation/);
  expect(multiple).toMatch(/aria-label="Previous Observation Date"[^>]*disabled/);
  expect(multiple).toContain('aria-label="Next Observation Date"');
});

test("playback can be disabled while another player is open", () => {
  const markup = renderToStaticMarkup(
    createElement(AtlasTimeline, {
      dates: ["2026-07-01T00:00:00Z", "2026-07-02T00:00:00Z"],
      index: 0,
      disabled: true,
      onEscape: () => {},
      onShare: () => {},
      onValueChange: () => {},
      onValueCommit: () => {},
    }),
  );
  expect(markup).toMatch(/<button[^>]*disabled[^>]*>[\s\S]*?Play<\/button>/);
});

test("reduced motion disables autoplay and explains manual date selection", () => {
  const markup = renderToStaticMarkup(
    createElement(AtlasTimeline, {
      dates: ["2026-07-01T00:00:00Z", "2026-07-02T00:00:00Z"],
      index: 0,
      reducedMotion: true,
      onEscape: () => {},
      onShare: () => {},
      onValueChange: () => {},
      onValueCommit: () => {},
    }),
  );
  expect(markup).toMatch(/<button[^>]*disabled[^>]*>[\s\S]*?Play<\/button>/);
  expect(markup).toContain("Autoplay is unavailable while reduced motion is enabled.");
  expect(markup).toContain('aria-valuetext="Jul 1, 2026"');
});
