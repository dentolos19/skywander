import { afterEach, expect, test } from "bun:test";

import { Effect } from "effect";

import { end, execute, run } from "./database";
const { decodeCandidateFilter, getCandidate, getCandidates } = await import("../src/lib/atlas/candidates.server");

const frameId = (index: number) => `00000000-0000-5000-8000-${String(index).padStart(12, "0")}`;
const evidence = {
  detections: [
    {
      observation_id: frameId(1),
      t: "2026-08-05T10:00:00Z",
      ra: 237.5,
      dec: -27.5,
      x: 10,
      y: 20,
      sigma_arcsec: 1.2,
      snr: 40,
      wavelength_um: 0.9,
      flags: ["OVERFLOW/OUTLIER"],
    },
  ],
  fit: {
    vx_arcsec_hr: 4,
    vy_arcsec_hr: -1,
    chi2_dof: 0.8,
    path: [{ observation_id: frameId(1), x: 10, y: 20, covered: true }],
  },
  explanation: ["moves 41σ beyond position error"],
  validation: [{ rule: "motion_significance", passed: true, value: 41.2, detail: "", hard: true }],
  soft_warnings: [],
  known_match: { name: "29 Amphitrite", median_offset_arcsec: 2.1 },
  predictions: [{ observation_id: frameId(1), name: "29 Amphitrite", x: 10, y: 20, vmag: 10.9, covered: true }],
};
const summary = {
  id: "0123456789abcdef",
  region: "amphitrite",
  grid: "grid",
  status: "known_object_match",
  priority: "high",
  ranker: "iforest",
  anomalyScore: 0.7,
  motionSignificance: 41.2,
  chi2Dof: 0.8,
  detectionCount: 12,
  ra: 237.5,
  dec: -27.5,
  speedArcsecHr: 4.1,
  evidence,
  runAt: "2026-11-10T00:00:00.000000Z",
};
afterEach(() => {
  execute.mockReset();
  end.mockClear();
});

test("candidate filters accept known values and reject unknown ones", async () => {
  expect(await Effect.runPromise(decodeCandidateFilter({ status: "eligible_for_review", priority: "" }))).toEqual({
    status: "eligible_for_review",
  });
  for (const bad of [{ status: "discovery" }, { priority: "urgent" }, { region: "../x" }]) {
    await expect(Effect.runPromise(decodeCandidateFilter(bad))).rejects.toThrow("Invalid candidate filter");
  }
});

test("the list maps rows to summaries with the known-object name and explanation", async () => {
  execute.mockResolvedValueOnce([summary]);
  const [candidate] = await run(getCandidates({ region: "amphitrite" }));
  expect(candidate.knownName).toBe("29 Amphitrite");
  expect(candidate.explanation).toEqual(["moves 41σ beyond position error"]);
  expect(end).toHaveBeenCalledTimes(1);
});

test("a malformed catalog row is a bad-gateway error, not a partial result", async () => {
  execute.mockResolvedValueOnce([{ ...summary, status: "confirmed_discovery" }]);
  await expect(run(getCandidates())).rejects.toThrow("catalog is invalid");
});

test("detail returns the evidence, frames and a non-discovery notice", async () => {
  execute.mockResolvedValueOnce([
    {
      ...summary,
      scoreIforest: 0.7,
      scoreLof: 1.2,
      scoreRobust: 9,
      vx: 4,
      vy: -1,
      referenceEpoch: "2026-08-08T12:00:00.000000Z",
    },
  ]);
  execute.mockResolvedValueOnce([
    { id: frameId(1), observedAt: "2026-08-05T10:00:00.000000Z", width: 580, height: 580 },
  ]);
  const detail = await run(getCandidate(summary.id));
  expect(detail.frames).toHaveLength(1);
  expect(detail.image).toEqual({ width: 580, height: 580 });
  expect(detail.notice).toContain("not a confirmed discovery");
  expect(detail.evidence.validation[0].rule).toBe("motion_significance");
});

test("unknown or malformed candidate IDs are not found", async () => {
  await expect(run(getCandidate("../etc"))).rejects.toThrow("not found");
  execute.mockResolvedValueOnce([]);
  await expect(run(getCandidate("0123456789abcdef"))).rejects.toThrow("not found");
});
