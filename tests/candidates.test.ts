import { afterEach, expect, test } from "bun:test";

import { candidateLabel, knownLabel } from "../src/lib/atlas/candidates";
import { execute, run } from "./helpers/database";
const { getRegionCandidates, getCandidateCutouts } = await import("../src/lib/atlas/candidates.server");

const request = "00000000-0000-4000-8000-000000000001";
const generation = "00000000-0000-4000-8000-000000000002";
const runId = "00000000-0000-4000-8000-000000000003";
const region = "00000000-0000-4000-8000-000000000004";
const version = "0".repeat(24);
const evidence = {
  detections: [
    {
      observation_id: "frame-1",
      t: "2026-08-05T10:00:00Z",
      ra: 237.5,
      dec: -27.5,
      x: 10,
      y: 20,
      sigma_arcsec: 1.2,
      snr: 40,
      wavelength_um: 0.9,
      flags: [],
    },
  ],
  fit: {
    vx_arcsec_hr: 4,
    vy_arcsec_hr: -1,
    chi2_dof: 0.8,
    path: [
      { observation_id: "frame-1", t: "2026-08-05T10:00:00Z", ra: 237.5, dec: -27.5, x: 10, y: 20, covered: true },
    ],
  },
  explanation: ["moves 41σ beyond position error"],
  validation: [{ rule: "motion_significance", passed: true, value: 41.2, detail: "", hard: true }],
  soft_warnings: [],
  known_match: {
    check: "matched",
    name: "29 Amphitrite",
    possible_name: null,
    median_offset_arcsec: 2.1,
    checked_exposures: 1,
    matched_exposures: 1,
  },
  features: { speed: 4.1 },
};
const row = {
  id: "0123456789abcdef",
  status: "known_object_match",
  priority: "high",
  ranker: "iforest",
  anomalyScore: 0.7,
  rankPercentile: 0.98,
  scoreIforest: 0.7,
  scoreLof: 1.2,
  scoreRobust: 9,
  motionSignificance: 41.2,
  chi2Dof: 0.8,
  detectionCount: 12,
  ra: 237.5,
  dec: -27.5,
  referenceEpoch: "2026-08-08T12:00:00.000000Z",
  speedArcsecHr: 4.1,
  evidence,
};
const runRow = {
  id: runId,
  generation,
  status: "complete",
  algorithmVersion: "2.0.0",
  ranker: "iforest",
  frameCount: 12,
  createdAt: "2026-11-12T00:00:00.000000Z",
  summary: {
    reason: null,
    message: "Searched 12 exposures.",
    frames_available: 12,
    frames_used: 12,
    known_lookup: { status: "complete", requested: 12, completed: 12, source: "JPL", error: null },
  },
};

afterEach(() => {
  execute.mockReset();
});

test("cutout images require the exact request, committed generation and candidate with a run-owned key", async () => {
  const key = `regions/${region}/${version}/candidates/${runId}/${row.id}.png`;
  execute.mockResolvedValueOnce([{ run: runId, region, version, key: `${version}/candidates/${runId}/${row.id}.png` }]);
  await expect(run(getCandidateCutouts(request, generation, row.id))).rejects.toThrow("evidence address is invalid");
  execute.mockResolvedValueOnce([{ run: runId, region, version, key }]);
  expect(await run(getCandidateCutouts(request, generation, row.id))).toBe(key);
  await expect(run(getCandidateCutouts("../other", generation, row.id))).rejects.toThrow(
    "Invalid candidate investigation address",
  );
  await expect(run(getCandidateCutouts(request, generation, "../../secret"))).rejects.toThrow(
    "Invalid candidate investigation address",
  );
  execute.mockResolvedValueOnce([]);
  await expect(run(getCandidateCutouts(request, generation, row.id))).rejects.toThrow("unavailable");
  execute.mockResolvedValueOnce([{ run: runId, region, version, key: `${version}/sources/private.fits` }]);
  await expect(run(getCandidateCutouts(request, generation, row.id))).rejects.toThrow("evidence address is invalid");
  execute.mockResolvedValueOnce([
    { run: runId, region, version, key: `regions/${request}/${version}/candidates/${runId}/${row.id}.png` },
  ]);
  await expect(run(getCandidateCutouts(request, generation, row.id))).rejects.toThrow("evidence address is invalid");
});

test("cutout metadata is public but private storage keys never leave the candidate API", async () => {
  execute.mockResolvedValueOnce([{ id: generation, job: null }]);
  execute.mockResolvedValueOnce([runRow]);
  execute.mockResolvedValueOnce([
    { ...row, evidence: { ...evidence, cutouts: { available: false, key: "private/object.png" } } },
  ]);
  const result = await run(getRegionCandidates(request));
  expect(result.candidates[0].evidence.cutouts).toEqual({ available: false });
  expect(JSON.stringify(result)).not.toContain("private/object.png");
});

test("malformed optional cutouts preserve the candidate and its evidence", async () => {
  execute.mockResolvedValueOnce([{ id: generation, job: null }]);
  execute.mockResolvedValueOnce([runRow]);
  execute.mockResolvedValueOnce([{ ...row, evidence: { ...evidence, cutouts: { available: true, frames: [] } } }]);
  const [candidate] = (await run(getRegionCandidates(request))).candidates;
  expect(candidate.evidence.cutouts).toEqual({ available: false });
  expect(candidate.evidence.detections).toHaveLength(1);
});

test("candidates come from the selected region's generation with scores, evidence and a notice", async () => {
  execute.mockResolvedValueOnce([{ id: generation, job: null }]);
  execute.mockResolvedValueOnce([runRow]);
  execute.mockResolvedValueOnce([row]);
  const result = await run(getRegionCandidates(request));
  expect(result.run?.status).toBe("complete");
  expect(result.run?.knownLookup).toEqual({ status: "complete", requested: 12, completed: 12 });
  expect(result.notice).toContain("None is a confirmed discovery");
  const [candidate] = result.candidates;
  expect(candidate.scores).toEqual({ iforest: 0.7, lof: 1.2, robust: 9 });
  expect(candidate.evidence.fit.path[0].ra).toBe(237.5);
  expect(knownLabel(candidate)).toBe("Matches 29 Amphitrite");
});

test("a generation without a detection run is reported as not searched", async () => {
  execute.mockResolvedValueOnce([{ id: generation, job: null }]);
  execute.mockResolvedValueOnce([]);
  expect(await run(getRegionCandidates(request))).toMatchObject({ run: null, candidates: [] });
});

test("skipped runs keep their reason instead of looking like an empty result", async () => {
  execute.mockResolvedValueOnce([{ id: generation, job: null }]);
  execute.mockResolvedValueOnce([
    {
      ...runRow,
      status: "skipped",
      frameCount: 0,
      summary: {
        reason: "too_few_frames",
        message: "Detection needs at least 3 usable exposures.",
        frames_available: 2,
      },
    },
  ]);
  execute.mockResolvedValueOnce([]);
  const result = await run(getRegionCandidates(request));
  expect(result.run).toMatchObject({
    status: "skipped",
    reason: "too_few_frames",
    framesAvailable: 2,
    knownLookup: null,
  });
  expect(result.candidates).toEqual([]);
});

test("an unfinished known-object check is never labelled unassociated", async () => {
  execute.mockResolvedValueOnce([{ id: generation, job: null }]);
  execute.mockResolvedValueOnce([runRow]);
  execute.mockResolvedValueOnce([
    {
      ...row,
      status: "eligible_for_review",
      evidence: {
        ...evidence,
        known_match: { ...evidence.known_match, check: "not_completed", name: null, possible_name: "29 Amphitrite" },
      },
    },
  ]);
  const [candidate] = (await run(getRegionCandidates(request))).candidates;
  expect(candidateLabel(candidate)).toBe("Unverified candidate");
  expect(knownLabel(candidate)).toContain("not completed");
});

test("invalid identifiers, unknown regions and malformed rows are rejected", async () => {
  await expect(run(getRegionCandidates("../etc"))).rejects.toThrow("Invalid region request ID");
  await expect(run(getRegionCandidates(request, "nope"))).rejects.toThrow("Invalid snapshot ID");
  execute.mockResolvedValueOnce([]);
  await expect(run(getRegionCandidates(request))).rejects.toThrow("no published analysis");
  execute.mockResolvedValueOnce([{ id: generation, job: null }]);
  execute.mockResolvedValueOnce([runRow]);
  execute.mockResolvedValueOnce([{ ...row, status: "confirmed_discovery" }]);
  await expect(run(getRegionCandidates(request))).rejects.toThrow("catalog is invalid");
});

test("candidate status retains the generation and independent job before a run is ready", async () => {
  const job = {
    id: runId,
    version: "3.0.0",
    state: "processing",
    counts: { discovered: 5, processed: 2 },
    error: null,
  };
  execute.mockResolvedValueOnce([{ id: generation, job }]).mockResolvedValueOnce([]);
  expect(await run(getRegionCandidates(request))).toMatchObject({ generation, job, run: null, candidates: [] });
});
