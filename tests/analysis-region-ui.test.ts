import { expect, test } from "bun:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { AtlasProducts } from "../src/components/atlas-products";
import { AtlasSpectrum } from "../src/components/atlas-spectrum";
import { regionParameters } from "../src/lib/atlas/regions";

const region = regionParameters({
  ra: 76.956526,
  dec: 30.401438,
  size_deg: 1,
  start_date: "2026-09-08",
  end_date: "2026-09-09",
  freq: "0.910um",
});

const props = { active: false, onRegions: () => {}, onRunningChange: () => {}, onView: () => {} };

test("analysis tools use the selected region without coordinate or map selection controls", () => {
  const spectrum = renderToStaticMarkup(
    createElement(AtlasSpectrum, {
      initialDates: { start: region.start_date, end: region.end_date },
      position: [region.ra, region.dec],
    }),
  );
  expect(spectrum).toContain("Selected Region Center");
  expect(spectrum).toContain("RA 76.9565°, Dec 30.4014°");
  const products = renderToStaticMarkup(createElement(AtlasProducts, { ...props, region }));
  for (const markup of [spectrum, products]) {
    for (const label of [
      "Pick On Map",
      "Map Center",
      "Use Current View",
      "Use Selected Region",
      "RA (Degrees)",
      "Region Width (Degrees)",
    ])
      expect(markup).not.toContain(label);
  }
  expect(products).not.toMatch(/<button[^>]* disabled=""[^>]*>Create Cube/);
});

test("spectral products require a selected region before creating a new cube", () => {
  const markup = renderToStaticMarkup(createElement(AtlasProducts, { ...props, region: null }));
  expect(markup).toContain("Choose a region before creating a product.");
  expect(markup).toMatch(/<button[^>]* disabled=""[^>]*>Create Cube/);
});
