import { expect, test } from "bun:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { AtlasCandidatePopup } from "../src/components/atlas-candidate-popup";
import type { Candidate } from "../src/lib/atlas/candidates";

const candidate: Candidate = {
  id: "0123456789abcdef",
  status: "eligible_for_review",
  priority: "high",
  ranker: "motion",
  anomalyScore: 0.7,
  rankPercentile: 0.98,
  scores: { iforest: 0.7, lof: 1.2, robust: 9 },
  motionSignificance: 41.2,
  chi2Dof: 0.8,
  detectionCount: 1,
  ra: 237.5,
  dec: -27.5,
  referenceEpoch: "2026-08-08T12:00:00Z",
  speedArcsecHr: 4.1,
  evidence: {
    detections: [
      {
        observation_id: "frame-1",
        t: "2026-08-05T10:00:00Z",
        ra: 237.5,
        dec: -27.5,
        sigma_arcsec: 1.2,
        snr: 40,
        wavelength_um: 0.9,
        flags: ["OUTLIER"],
      },
    ],
    fit: { vx_arcsec_hr: 4, vy_arcsec_hr: -1, chi2_dof: 0.8, path: [] },
    explanation: ["Moves beyond position error."],
    validation: [{ rule: "motion_significance", passed: true, value: 41.2, detail: "Supported.", hard: true }],
    soft_warnings: ["Wavelength changes between frames."],
    known_match: {
      check: "not_completed",
      name: null,
      possible_name: null,
      median_offset_arcsec: null,
      checked_exposures: 0,
      matched_exposures: 0,
    },
  },
};

test("candidate overview stays cautious while keeping detailed evidence available", () => {
  const markup = renderToStaticMarkup(
    createElement(AtlasCandidatePopup, {
      candidate,
      run: null,
      notice: "None is a confirmed discovery.",
      position: { x: 150, y: 150 },
      bounds: { width: 390, height: 720 },
      onClose() {},
      onInvestigate() {},
    }),
  );
  expect(markup).toContain("Unverified candidate");
  expect(markup).toContain("None is a confirmed discovery.");
  expect(markup).toContain("Wavelength changes between frames.");
  expect(markup).toContain("Why It Was Flagged");
  expect(markup).toContain("Validation Rules");
  expect(markup).toContain("Observation Details");
  expect(markup).toContain("OUTLIER");
  expect(markup).toContain("frame-1");
  expect(markup).toContain("<details");
});

test("candidate evidence stays clear of phone navigation and playback controls", () => {
  for (const y of [20, 400, 710]) {
    const markup = renderToStaticMarkup(
      createElement(AtlasCandidatePopup, {
        candidate,
        run: null,
        notice: "No confirmed discovery.",
        position: { x: 195, y },
        bounds: { width: 390, height: 720 },
        onClose() {},
        onInvestigate() {},
      }),
    );
    const top = Number(markup.match(/top:([0-9.]+)px/)?.[1]);
    const height = Number(markup.match(/height:([0-9.]+)px/)?.[1]);
    expect(top).toBeGreaterThanOrEqual(128);
    expect(top + height).toBeLessThanOrEqual(720 - 136);
  }
});
