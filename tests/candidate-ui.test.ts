import { expect, test } from "bun:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { AtlasCandidatePopup } from "../src/components/atlas-candidate-popup";
import { CandidatePosition } from "../src/components/atlas-candidates";
import { type Candidate, CANDIDATE_VERSION, type RegionCandidates } from "../src/lib/atlas/candidates";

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

test("candidate list shows the observed map anchor rather than an extrapolated reference position", () => {
  const moving: Candidate = {
    ...candidate,
    ra: 245.767,
    dec: 66.871,
    evidence: {
      ...candidate.evidence,
      detections: [
        { ...candidate.evidence.detections[0], t: "2026-07-11T10:37:37Z", ra: 248.447, dec: 66.685 },
        { ...candidate.evidence.detections[0], t: "2026-07-11T08:56:37Z", ra: 248.249, dec: 66.7 },
        { ...candidate.evidence.detections[0], t: "2026-07-11T08:58:46Z", ra: 248.253, dec: 66.699 },
      ],
    },
  };
  const markup = renderToStaticMarkup(createElement(CandidatePosition, { candidate: moving }));
  expect(markup).toContain("Observed position: RA 248.253°, Dec 66.699°");
  expect(markup).not.toContain("245.767°");

  const noDetections = { ...moving, evidence: { ...moving.evidence, detections: [] } };
  const fallback = renderToStaticMarkup(createElement(CandidatePosition, { candidate: noDetections }));
  expect(fallback).toContain("Sky position: RA 245.767°, Dec 66.871°");
  expect(fallback).not.toContain("Observed position");
});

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

test("candidate processing is an explicit action with shared cancellation and recovery", async () => {
  const { AtlasCandidates } = await import("../src/components/atlas-candidates");
  const render = (job: RegionCandidates["job"]) =>
    renderToStaticMarkup(
      createElement(AtlasCandidates, {
        hasRegion: true,
        onRegions: () => {},
        onRunningChange: () => {},
        requestId: "00000000-0000-4000-8000-000000000001",
        error: "",
        showInsufficient: false,
        data: { generation: "00000000-0000-4000-8000-000000000002", job, run: null, notice: "", candidates: [] },
        setShowInsufficient: () => {},
        onSelect: () => {},
        onRetry: () => {},
      }),
    );
  expect(render(null)).toContain("Run Candidate Search");
  const job = {
    id: "00000000-0000-4000-8000-000000000003",
    state: "processing" as const,
    version: CANDIDATE_VERSION,
    counts: { discovered: 5, processed: 2 },
    error: null,
  };
  expect(render(job)).toContain("Cancel Search");
  expect(render(job)).toContain("stops it for everyone");
  expect(render(job)).not.toContain("Run Candidate Search");
  expect(render({ ...job, state: "failed" })).toContain("Start Again");
  const previous = render({ ...job, state: "ready", version: "2" });
  expect(previous).toContain("newer detector");
  expect(previous).toContain("Run Candidate Search");
  expect(previous).not.toContain("Start Again");
  expect(render({ ...job, state: "ready" })).not.toContain("Run Candidate Search");
});
