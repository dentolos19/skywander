import { expect, test } from "bun:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { type AnalysisTab, AtlasAnalysis } from "../src/components/atlas-analysis";

const render = (running: Partial<Record<AnalysisTab, boolean>>) =>
  renderToStaticMarkup(
    createElement(AtlasAnalysis, {
      initialized: true,
      open: false,
      onOpenChange: () => {},
      onRegions: () => {},
      region: null,
      selecting: false,
      tab: "view",
      onTabChange: () => {},
      running,
      children: { view: null, spectrum: null, candidates: null, products: null },
    }),
  );

test.each(["spectrum", "candidates", "products", "view"] as const)(
  "the closed Analysis button shows %s work even when a different tab is selected",
  (tab) => {
    const markup = render({ [tab]: true });
    expect(markup).toContain('data-walkthrough="analysis" aria-busy="true"');
    expect(markup).toContain("lucide-loader-circle");
    expect(markup).toContain("motion-reduce:animate-none");
  },
);

test("the Analysis button returns to its normal icon when all tools stop", () => {
  const markup = render({ spectrum: false, candidates: false, products: false, view: false });
  expect(markup).not.toContain('aria-busy="true"');
  expect(markup).not.toContain("lucide-loader-circle");
  expect(markup).toContain("lucide-chart-no-axes-combined");
});
