import { expect, test } from "bun:test";

import { Schema } from "effect";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { AtlasCandidateInvestigation } from "../src/components/atlas-candidate-investigation";
import { AtlasExposures } from "../src/components/atlas-exposures";
import type { Candidate } from "../src/lib/atlas/candidates";
import { ExposureSequence } from "../src/lib/atlas/exposures";

const generation = "00000000-0000-4000-8000-000000000002";
const frame = {
  observation_id: "observation-1",
  t: "2026-08-05T10:00:00.123456Z",
  coverage: 0.75,
  wavelength_min_um: 0.9,
  wavelength_max_um: 0.95,
};
const ready = { available: true, generation, width: 100, height: 80, frames_total: 1, frames: [frame] };
const decode = Schema.decodeUnknownSync(ExposureSequence);

test("accepts bounded exposure metadata and unavailable generations", () => {
  expect(decode(ready)).toEqual(ready);
  expect(decode({ available: false, generation })).toEqual({ available: false, generation });
  expect(decode({ ...ready, frames: [{ ...frame, wavelength_min_um: null, wavelength_max_um: null }] }).available).toBe(
    true,
  );
});

test("rejects malformed or unbounded exposure sequences", () => {
  expect(() => decode({ ...ready, width: 641 })).toThrow();
  expect(() => decode({ ...ready, frames_total: 0 })).toThrow();
  expect(() => decode({ ...ready, frames: [] })).toThrow();
  expect(() => decode({ ...ready, frames: Array(13).fill(frame), frames_total: 13 })).toThrow();
  expect(() => decode({ ...ready, frames: [{ ...frame, t: "not a date" }] })).toThrow();
  expect(() => decode({ ...ready, frames: [{ ...frame, coverage: 1.5 }] })).toThrow();
});

test("exposure panel opens in a loading state without requiring a candidate", () => {
  const markup = renderToStaticMarkup(
    createElement(AtlasExposures, { requestId: generation, snapshot: generation, onClose: () => {} }),
  );
  expect(markup).toContain('aria-label="Region Exposures"');
  expect(markup).toContain("Loading exposure details");
  expect(markup).toContain('data-slot="skeleton"');
  expect(markup).not.toContain("candidate");
});

test("candidate investigation highlights missing coverage and explains its images", () => {
  const candidate = {
    status: "eligible_for_review",
    evidence: {
      known_match: { check: "not_completed" },
      cutouts: {
        available: true,
        size: 32,
        scale_arcsec: 6.2,
        frames_total: 1,
        frames: [{ ...frame, coverage: 0, target_covered: false, detected: false, marker_x: 1, marker_y: 1 }],
      },
    },
  } as Candidate;
  const markup = renderToStaticMarkup(
    createElement(AtlasCandidateInvestigation, { candidate, requestId: generation, generation, onClose: () => {} }),
  );
  expect(markup).toContain("No confirmed discovery");
  expect(markup).toContain("This exposure has no usable pixels");
  expect(markup).toContain("About These Images");
  expect(markup).toContain('data-slot="skeleton"');
});
