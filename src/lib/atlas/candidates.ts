import { Schema } from "effect";

import { Timestamp } from "#/lib/manifest";

import { Uuid } from "./selection";

// A candidate is a possible moving source that needs investigation, never a confirmed discovery.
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
  known_object_match: "Known object",
  eligible_for_review: "Unassociated candidate",
  artifact_suspect: "Artifact suspect",
  insufficient_evidence: "Insufficient evidence",
};

export const CANDIDATE_KEY_PATTERN = /^[0-9a-f]{16}$/;
export const CandidateKey = Schema.String.check(Schema.isPattern(CANDIDATE_KEY_PATTERN));
const Name = Schema.String.check(Schema.isPattern(/^[\w.-]{1,64}$/));

export const CandidateFilter = Schema.Struct({
  region: Schema.optional(Name),
  grid: Schema.optional(Name),
  status: Schema.optional(CandidateStatus),
  priority: Schema.optional(CandidatePriority),
});
export type CandidateFilter = typeof CandidateFilter.Type;

export const CandidateSummary = Schema.Struct({
  id: CandidateKey,
  region: Schema.String,
  grid: Schema.String,
  status: CandidateStatus,
  priority: CandidatePriority,
  ranker: Schema.String,
  anomalyScore: Schema.Finite,
  motionSignificance: Schema.Finite,
  chi2Dof: Schema.Finite,
  detectionCount: Schema.Int,
  ra: Schema.Finite,
  dec: Schema.Finite,
  speedArcsecHr: Schema.Finite,
  knownName: Schema.NullOr(Schema.String),
  explanation: Schema.mutable(Schema.Array(Schema.String)),
  runAt: Timestamp,
});
export type CandidateSummary = typeof CandidateSummary.Type;

const Detection = Schema.Struct({
  observation_id: Schema.String,
  t: Timestamp,
  ra: Schema.Finite,
  dec: Schema.Finite,
  x: Schema.Finite,
  y: Schema.Finite,
  sigma_arcsec: Schema.Finite,
  snr: Schema.Finite,
  wavelength_um: Schema.NullOr(Schema.Finite),
  flags: Schema.mutable(Schema.Array(Schema.String)),
});
const PathPoint = Schema.Struct({
  observation_id: Schema.String,
  x: Schema.Finite,
  y: Schema.Finite,
  covered: Schema.Boolean,
});
const Prediction = Schema.Struct({
  observation_id: Schema.String,
  name: Schema.String,
  x: Schema.Finite,
  y: Schema.Finite,
  vmag: Schema.Finite,
  covered: Schema.Boolean,
});
const ValidationRule = Schema.Struct({
  rule: Schema.String,
  passed: Schema.Boolean,
  value: Schema.NullOr(Schema.Finite),
  detail: Schema.String,
  hard: Schema.Boolean,
});
export const CandidateEvidence = Schema.Struct({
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
    name: Schema.NullOr(Schema.String),
    median_offset_arcsec: Schema.NullOr(Schema.Finite),
  }),
  predictions: Schema.mutable(Schema.Array(Prediction)),
});
export type CandidateEvidence = typeof CandidateEvidence.Type;

export const CandidateFrame = Schema.Struct({
  id: Uuid,
  observedAt: Timestamp,
});
export const CandidateDetail = Schema.Struct({
  ...CandidateSummary.fields,
  scores: Schema.Struct({
    iforest: Schema.Finite,
    lof: Schema.Finite,
    robust: Schema.Finite,
  }),
  velocity: Schema.Struct({ vxArcsecHr: Schema.Finite, vyArcsecHr: Schema.Finite }),
  referenceEpoch: Timestamp,
  evidence: CandidateEvidence,
  frames: Schema.mutable(Schema.Array(CandidateFrame)),
  image: Schema.Struct({ width: Schema.Int, height: Schema.Int }),
  notice: Schema.String,
});
export type CandidateDetail = typeof CandidateDetail.Type;

export const CANDIDATE_NOTICE =
  "An automated candidate is a possible moving source that needs investigation. It is not a confirmed discovery.";
