import { expect, test } from "bun:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { AtlasMap } from "../src/components/atlas-map";
import { parseMapSearch } from "../src/lib/atlas/map";

test("SPHEREx controls appear only in analysis mode", () => {
  const request = "00000000-0000-5000-8000-000000000001";
  const render = (mode: string) =>
    renderToStaticMarkup(createElement(AtlasMap, { initial: parseMapSearch({ mode, request }) }));
  const exploration = render("explore");
  expect(exploration).toContain("Identify Object");
  expect(exploration).toContain("Library</button>");
  expect(exploration).not.toContain("Analysis</button>");
  expect(exploration).not.toContain("Regions</button>");
  expect(exploration).not.toContain("Cached Regions");
  expect(exploration).not.toContain("SPHEREx Timeline");
  const analysis = render("spherex");
  expect(analysis).not.toContain("Library</button>");
  expect(analysis).toContain("Analysis</button>");
  expect(analysis).toContain("Regions</button>");
  expect(analysis).toContain("Cached Regions");
  expect(analysis).not.toContain('aria-label="SPHEREx Region Controls"');
  expect(analysis).not.toContain("SPHEREx Timeline");
  const noRegion = renderToStaticMarkup(createElement(AtlasMap, { initial: parseMapSearch({ mode: "spherex" }) }));
  expect(noRegion).not.toContain("SPHEREx Timeline");
  expect(noRegion).not.toContain("No SPHEREx Imagery Yet");
});
