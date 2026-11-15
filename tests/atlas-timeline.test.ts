import { expect, test } from "bun:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { AtlasTimeline } from "../src/components/atlas-timeline";

test.each([8, 31])("the timeline labels all %i available dates and keeps markers in the slider", (count) => {
  const dates = Array.from({ length: count }, (_, index) => `2026-07-${String(index + 1).padStart(2, "0")}T00:00:00Z`);
  const markup = renderToStaticMarkup(
    createElement(AtlasTimeline, {
      dates,
      index: count - 1,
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

test("playback is offered only for multiple dates and describes cumulative imagery", () => {
  const render = (dates: string[]) =>
    renderToStaticMarkup(
      createElement(AtlasTimeline, {
        dates,
        index: 0,
        onValueChange: () => {},
        onValueCommit: () => {},
      }),
    );
  const first = "2026-07-01T00:00:00Z";
  expect(render([first])).not.toContain("Play Dates");
  const multiple = render([first, "2026-07-02T00:00:00Z"]);
  expect(multiple).toContain("Play Dates");
  expect(multiple).toMatch(/<p class="(?![^"]*sr-only)[^"]*">Cumulative images: each pixel/);
});

test("playback can be disabled while another player is open", () => {
  const markup = renderToStaticMarkup(
    createElement(AtlasTimeline, {
      dates: ["2026-07-01T00:00:00Z", "2026-07-02T00:00:00Z"],
      index: 0,
      disabled: true,
      onValueChange: () => {},
      onValueCommit: () => {},
    }),
  );
  expect(markup).toMatch(/<button[^>]*disabled[^>]*>[\s\S]*?Play Dates<\/button>/);
});

test("reduced motion disables autoplay and explains manual date selection", () => {
  const markup = renderToStaticMarkup(
    createElement(AtlasTimeline, {
      dates: ["2026-07-01T00:00:00Z", "2026-07-02T00:00:00Z"],
      index: 0,
      reducedMotion: true,
      onValueChange: () => {},
      onValueCommit: () => {},
    }),
  );
  expect(markup).toMatch(/<button[^>]*disabled[^>]*>[\s\S]*?Play Dates<\/button>/);
  expect(markup).toContain("Reduced motion is enabled. Autoplay is off; use the slider to change dates.");
  expect(markup).toContain('aria-valuetext="Jul 1, 2026"');
});
