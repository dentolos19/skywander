import { Schema } from "effect";

import { Timestamp } from "#/lib/manifest";

import processing from "../../../src-worker/processing-version.json";
import { RegionState } from "./regions";
import { Uuid } from "./selection";

export const CANDIDATE_VERSION = processing.candidate_version;

// A candidate is a possible moving source that needs investigation, never a confirmed discovery.
export const CANDIDATE_NOTICE =
  "Automated candidates are possible moving sources that need investigation. None is a confirmed discovery. Scores rank review priority; they are not probabilities.";

export const CANDIDATE_STATUSES = [
  "eligible_for_review",
  "known_object_match",
  "artifact_suspect",
  "insufficient_evidence",
] as const;
export const CANDIDATE_PRIORITIES = ["high", "medium", "low"] as const;
export const CandidateStatus = Schema.Literals(CANDIDATE_STATUSES);
export const CandidatePriority = Schema.Literals(CANDIDATE_PRIORITIES);
export type CandidateStatus = typeof CandidateStatus.Type;
export type CandidatePriority = typeof CandidatePriority.Type;

export const STATUS_LABELS: Record<CandidateStatus, string> = {
  known_object_match: "Known object candidate",
  eligible_for_review: "Unassociated candidate",
  artifact_suspect: "Artifact suspect",
  insufficient_evidence: "Insufficient evidence",
};
export const STATUS_COLORS: Record<CandidateStatus, string> = {
  eligible_for_review: "#f472b6",
  known_object_match: "#7dd3fc",
  artifact_suspect: "#fbbf24",
  insufficient_evidence: "#a1a1aa",
};
export const RANKER_LABELS: Record<string, string> = {
  iforest: "Isolation Forest",
  lof: "Local Outlier Factor",
  robust: "Robust z-score",
  motion: "Motion significance",
};
export const KNOWN_CHECK_LABELS = {
  matched: "Matches a known object",
  no_match: "No known object matched",
  not_completed: "Known-object check not completed",
} as const;

export const CandidateKey = Schema.String.check(Schema.isPattern(/^[0-9a-f]{16}$/));

const Detection = Schema.Struct({
  observation_id: Schema.String,
  t: Timestamp,
  ra: Schema.Finite,
  dec: Schema.Finite,
  sigma_arcsec: Schema.Finite,
  centroid_model: Schema.optionalKey(Schema.Literals(["integrated_gaussian", "moments"])),
  centroid_fit_chi2: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
  centroid_valid: Schema.optionalKey(Schema.Boolean),
  snr: Schema.Finite,
  wavelength_um: Schema.NullOr(Schema.Finite),
  flags: Schema.mutable(Schema.Array(Schema.String)),
});
const PathPoint = Schema.Struct({
  observation_id: Schema.String,
  t: Timestamp,
  ra: Schema.Finite,
  dec: Schema.Finite,
  covered: Schema.Boolean,
});
const ValidationRule = Schema.Struct({
  rule: Schema.String,
  passed: Schema.Boolean,
  value: Schema.NullOr(Schema.Finite),
  detail: Schema.String,
  hard: Schema.Boolean,
});
const ReadyCutouts = Schema.Struct({
  available: Schema.Literal(true),
  size: Schema.Int.check(Schema.isBetween({ minimum: 32, maximum: 640 })),
  scale_arcsec: Schema.Finite.check(Schema.isGreaterThan(0)),
  frames_total: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 150 })),
  frames: Schema.mutable(
    Schema.Array(
      Schema.Struct({
        observation_id: Schema.String,
        t: Timestamp,
        coverage: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
        target_covered: Schema.Boolean,
        detected: Schema.Boolean,
        marker_x: Schema.Finite,
        marker_y: Schema.Finite,
        wavelength_min_um: Schema.NullOr(Schema.Finite),
        wavelength_max_um: Schema.NullOr(Schema.Finite),
      }),
    ).check(Schema.isMinLength(1), Schema.isMaxLength(12)),
  ),
});
export const CandidateCutouts = Schema.Union([Schema.Struct({ available: Schema.Literal(false) }), ReadyCutouts]);
export type CandidateCutouts = typeof CandidateCutouts.Type;
export const CandidateEvidence = Schema.Struct({
  cutouts: Schema.optionalKey(CandidateCutouts),
  detections: Schema.mutable(Schema.Array(Detection)),
  fit: Schema.Struct({
    vx_arcsec_hr: Schema.Finite,
    vy_arcsec_hr: Schema.Finite,
    chi2_dof: Schema.Finite,
    path: Schema.mutable(Schema.Array(PathPoint)),
  }),
  explanation: Schema.mutable(Schema.Array(Schema.String)),
  validation: Schema.mutable(Schema.Array(ValidationRule)),
  soft_warnings: Schema.mutable(Schema.Array(Schema.String)),
  known_match: Schema.Struct({
    check: Schema.Literals(["matched", "no_match", "not_completed"]),
    name: Schema.NullOr(Schema.String),
    possible_name: Schema.NullOr(Schema.String),
    median_offset_arcsec: Schema.NullOr(Schema.Finite),
    checked_exposures: Schema.Int,
    matched_exposures: Schema.Int,
  }),
});
export type CandidateEvidence = typeof CandidateEvidence.Type;

export const Candidate = Schema.Struct({
  id: CandidateKey,
  status: CandidateStatus,
  priority: CandidatePriority,
  ranker: Schema.String,
  anomalyScore: Schema.Finite,
  rankPercentile: Schema.Finite,
  scores: Schema.Struct({ iforest: Schema.Finite, lof: Schema.Finite, robust: Schema.Finite }),
  motionSignificance: Schema.Finite,
  chi2Dof: Schema.Finite,
  detectionCount: Schema.Int,
  ra: Schema.Finite,
  dec: Schema.Finite,
  referenceEpoch: Timestamp,
  speedArcsecHr: Schema.Finite,
  evidence: CandidateEvidence,
});
export type Candidate = typeof Candidate.Type;

export const CandidateRunStatus = Schema.Literals(["complete", "incomplete", "skipped", "failed"]);
export const CandidateRun = Schema.Struct({
  id: Uuid,
  generation: Uuid,
  status: CandidateRunStatus,
  reason: Schema.NullOr(Schema.String),
  message: Schema.String,
  algorithmVersion: Schema.String,
  ranker: Schema.String,
  framesUsed: Schema.Int,
  framesAvailable: Schema.Int,
  knownLookup: Schema.NullOr(
    Schema.Struct({
      status: Schema.Literals(["complete", "partial", "unavailable", "not_needed"]),
      requested: Schema.Int,
      completed: Schema.Int,
    }),
  ),
  createdAt: Timestamp,
});
export type CandidateRun = typeof CandidateRun.Type;

export const CandidateJob = Schema.Struct({
  id: Uuid,
  version: Schema.optionalKey(Schema.String),
  state: RegionState,
  counts: Schema.Record(Schema.String, Schema.Finite),
  error: Schema.NullOr(Schema.String),
});

// No run means nothing was searched, which differs from a completed search finding nothing.
export const RegionCandidates = Schema.Struct({
  generation: Schema.optionalKey(Uuid),
  job: Schema.optionalKey(Schema.NullOr(CandidateJob)),
  run: Schema.NullOr(CandidateRun),
  notice: Schema.String,
  candidates: Schema.mutable(Schema.Array(Candidate)),
});
export type RegionCandidates = typeof RegionCandidates.Type;

export function knownLabel(candidate: Candidate) {
  const match = candidate.evidence.known_match;
  if (match.check === "matched" && match.name) return `Matches ${match.name}`;
  if (match.check === "not_completed" && match.possible_name)
    return `${KNOWN_CHECK_LABELS.not_completed} (possibly ${match.possible_name})`;
  return KNOWN_CHECK_LABELS[match.check];
}

// "Unassociated" is only earned by a completed known-object check.
export function candidateLabel(candidate: Candidate) {
  if (candidate.status === "eligible_for_review" && candidate.evidence.known_match.check === "not_completed")
    return "Unverified candidate";
  return STATUS_LABELS[candidate.status];
}
