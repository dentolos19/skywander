import { expect, test } from "bun:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { AtlasExample, cachedExample } from "../src/components/atlas-example";
import { type CachedRegion, PROCESSING_VERSION } from "../src/lib/atlas/regions";

function snapshot(id: string, day: string, freq = "0.910um", coverage = 0.5) {
  return { id, cutoff_at: `${day}T00:00:00Z`, freq, coverage };
}

function field(id: string, snapshots: CachedRegion["snapshots"]): CachedRegion {
  return {
    id,
    request_id: id,
    geometry: { ra: 270, dec: 66, size_deg: 0.3, pixel_scale_arcsec: 6.2, footprint: [] },
    parameters: {
      ra: 270,
      dec: 66,
      size_deg: 0.3,
      start_date: "2026-07-01",
      end_date: "2026-07-31",
      freq: "0.910um",
      collection: "spherex_dr1_qr3",
      pixel_scale_arcsec: 6.2,
      processing_version: PROCESSING_VERSION,
    },
    state: "ready",
    created_at: "2026-08-01T00:00:00Z",
    published_at: "2026-08-01T00:00:00Z",
    snapshots,
  };
}

test("examples require distinct usable dates at the request wavelength", () => {
  const duplicate = field("duplicate", [snapshot("one", "2026-07-01"), snapshot("one", "2026-07-02")]);
  const sameDay = field("same-day", [snapshot("one", "2026-07-01"), snapshot("two", "2026-07-01")]);
  const otherBand = field("other-band", [
    snapshot("one", "2026-07-01"),
    snapshot("two", "2026-07-02", "0.931um"),
    snapshot("three", "2026-07-03", "0.910um", 0),
  ]);
  expect(cachedExample([duplicate, sameDay, otherBand])).toBeNull();
  expect(renderToStaticMarkup(createElement(AtlasExample, { cachedRegions: [], onOpen: () => {} }))).toBe("");
});

test("examples favor the longest span and then the greatest number of dates", () => {
  const short = field("short", [
    snapshot("a", "2026-07-01"),
    snapshot("b", "2026-07-02"),
    snapshot("c", "2026-07-03"),
    snapshot("d", "2026-07-04"),
  ]);
  const long = field("long", [snapshot("a", "2026-07-01"), snapshot("b", "2026-07-10")]);
  const moreDates = field("more-dates", [
    snapshot("a", "2026-07-01"),
    snapshot("b", "2026-07-05"),
    snapshot("c", "2026-07-10"),
  ]);
  expect(cachedExample([short, long])?.region).toBe(long);
  expect(cachedExample([short, long, moreDates])?.region).toBe(moreDates);

  const markup = renderToStaticMarkup(createElement(AtlasExample, { cachedRegions: [moreDates], onOpen: () => {} }));
  const text = markup.replace(/<[^>]*>/g, "");
  expect(text).toContain("Explore Cached Observations");
  expect(text).toContain("3 dates · 0.910 µm · Jul 1, 2026 – Jul 10, 2026 UTC");
  expect(text).toContain("Field imagery; motion is not confirmed.");
});
