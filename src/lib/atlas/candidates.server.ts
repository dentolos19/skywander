import { sql } from "drizzle-orm";
import { Effect, Option, Schema } from "effect";

import { type Database, query } from "#/lib/database/database.server";
import { contains } from "#/lib/database/sqlite";
import { DataError } from "#/lib/errors";
import { Timestamp } from "#/lib/manifest";

import {
  CANDIDATE_NOTICE,
  CandidateCutouts,
  CandidateEvidence,
  CandidateJob,
  CandidateKey,
  CandidatePriority,
  CandidateRunStatus,
  CandidateStatus,
  type RegionCandidates,
} from "./candidates";
import { decodeId, Uuid } from "./selection";

const LIMIT = 200;

const RunRow = Schema.Struct({
  id: Uuid,
  generation: Uuid,
  status: CandidateRunStatus,
  algorithmVersion: Schema.String,
  ranker: Schema.String,
  frameCount: Schema.Int,
  createdAt: Timestamp,
  summary: Schema.Struct({
    reason: Schema.optionalKey(Schema.NullOr(Schema.String)),
    message: Schema.optionalKey(Schema.String),
    frames_available: Schema.optionalKey(Schema.Int),
    frames_used: Schema.optionalKey(Schema.Int),
    known_lookup: Schema.optionalKey(
      Schema.Struct({
        status: Schema.Literals(["complete", "partial", "unavailable", "not_needed"]),
        requested: Schema.Int,
        completed: Schema.Int,
      }),
    ),
  }),
});

export const getCandidateCutouts = Effect.fn("getCandidateCutouts")(function* (
  requestId: string,
  generation: string,
  candidateId: string,
): Effect.fn.Return<string, DataError, Database> {
  yield* Schema.decodeUnknownEffect(Schema.Struct({ requestId: Uuid, generation: Uuid, candidateId: CandidateKey }))({
    requestId,
    generation,
    candidateId,
  }).pipe(Effect.mapError(() => new DataError({ message: "Invalid candidate investigation address.", status: 400 })));
  const [row] = yield* query(
    sql`SELECT r.id AS run, q.region_id AS region, s.atlas_version AS version, c.evidence->'cutouts'->>'key' AS key
      FROM atlas_region_generations g
      JOIN atlas_region_requests q ON q.id=g.request_id
      JOIN atlas_candidate_runs r ON r.generation_id=g.id AND r.request_id=g.request_id
      JOIN atlas_product_requests p ON p.id=r.product_id
      JOIN atlas_candidates c ON c.run_id=r.id
      JOIN json_each(g.snapshot_ids) member JOIN atlas_snapshots s ON s.id=member.value
      WHERE g.id=lower(${generation}) AND g.request_id=lower(${requestId}) AND json_array_length(g.snapshot_ids)>0
        AND c.candidate_key=${candidateId} AND c.evidence->'cutouts'->'available'='true'
        AND p.state='ready'
      ORDER BY r.created_at DESC,r.id DESC LIMIT 1`,
    Schema.Struct({
      run: Uuid,
      region: Uuid,
      version: Schema.String.check(Schema.isPattern(/^[a-f0-9]{24}$/)),
      key: Schema.NullOr(Schema.String),
    }),
  );
  if (!row?.key)
    return yield* new DataError({ message: "Exposure cutouts are unavailable for this candidate.", status: 404 });
  const suffix = `${row.version}/candidates/${row.run}/${candidateId}.png`;
  if (row.key !== `regions/${row.region}/${suffix}`)
    return yield* new DataError({ message: "The candidate evidence address is invalid.", status: 502 });
  return row.key;
});

const CandidateRow = Schema.Struct({
  id: Schema.String,
  status: CandidateStatus,
  priority: CandidatePriority,
  ranker: Schema.String,
  anomalyScore: Schema.Finite,
  rankPercentile: Schema.Finite,
  scoreIforest: Schema.Finite,
  scoreLof: Schema.Finite,
  scoreRobust: Schema.Finite,
  motionSignificance: Schema.Finite,
  chi2Dof: Schema.Finite,
  detectionCount: Schema.Int,
  ra: Schema.Finite,
  dec: Schema.Finite,
  referenceEpoch: Timestamp,
  speedArcsecHr: Schema.Finite,
  evidence: Schema.Struct({ ...CandidateEvidence.fields, cutouts: Schema.optionalKey(Schema.Unknown) }),
});

// Candidates belong to one committed generation, chosen by the same rule as the map catalog (ADR 0051).
export const getRegionCandidates = Effect.fn("getRegionCandidates")(function* (
  requestId: string,
  snapshotId?: string | null,
): Effect.fn.Return<RegionCandidates, DataError, Database> {
  yield* decodeId(requestId, "Invalid region request ID.");
  if (snapshotId) yield* decodeId(snapshotId, "Invalid snapshot ID.");
  const snapshot = snapshotId || null;
  const [generation] = yield* query(
    sql`SELECT g.id, (SELECT json_object('id',p.id,'version',p.version,'state',p.state,'counts',json(p.counts),
        'error',CASE WHEN p.state='failed' THEN 'Candidate processing failed. Try again.' ELSE p.error END)
        FROM atlas_product_requests p WHERE p.kind='candidates'
          AND json_extract(p.parameters,'$.request_id')=r.id AND json_extract(p.parameters,'$.generation_id')=g.id
        ORDER BY p.created_at DESC,p.id DESC LIMIT 1) AS job
      FROM atlas_region_requests r JOIN atlas_region_generations g ON g.request_id=r.id
      WHERE r.id=lower(${requestId}) AND (
        (${snapshot} IS NULL AND g.id=r.published_generation_id)
        OR (${snapshot} IS NOT NULL AND ${contains(sql`g.snapshot_ids`, sql`lower(${snapshot})`)}))
      ORDER BY (g.id=r.published_generation_id) DESC, g.created_at DESC, g.id DESC LIMIT 1`,
    Schema.Struct({ id: Uuid, job: Schema.optionalKey(Schema.NullOr(CandidateJob)) }),
  );
  if (!generation) return yield* new DataError({ message: "This region has no published analysis.", status: 404 });
  const [run] = yield* query(
    sql`SELECT r.id, r.generation_id AS generation, r.status, r.algorithm_version AS "algorithmVersion", r.ranker,
      r.frame_count AS "frameCount", r.created_at AS "createdAt", r.summary
      FROM atlas_candidate_runs r JOIN atlas_product_requests p ON p.id=r.product_id
      WHERE r.generation_id=${generation.id} AND r.request_id=lower(${requestId})
        AND p.state='ready'
      ORDER BY r.created_at DESC,r.id DESC LIMIT 1`,
    RunRow,
  );
  const context = { generation: generation.id, job: generation.job ?? null };
  if (!run) return { ...context, run: null, notice: CANDIDATE_NOTICE, candidates: [] };
  const rows = yield* query(
    sql`SELECT candidate_key AS id, status, priority, ranker, anomaly_score AS "anomalyScore",
      rank_percentile AS "rankPercentile", score_iforest AS "scoreIforest", score_lof AS "scoreLof",
      score_robust AS "scoreRobust", motion_significance AS "motionSignificance", chi2_dof AS "chi2Dof",
      detection_count AS "detectionCount", reference_ra AS ra, reference_dec AS dec,
      reference_epoch AS "referenceEpoch", speed_arcsec_hr AS "speedArcsecHr", evidence
      FROM atlas_candidates WHERE run_id=${run.id}
      ORDER BY CASE priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, anomaly_score DESC, candidate_key
      LIMIT ${LIMIT}`,
    CandidateRow,
  );
  return {
    ...context,
    run: {
      id: run.id,
      generation: run.generation,
      status: run.status,
      reason: run.summary.reason ?? null,
      message: run.summary.message ?? "",
      algorithmVersion: run.algorithmVersion,
      ranker: run.ranker,
      framesUsed: run.summary.frames_used ?? run.frameCount,
      framesAvailable: run.summary.frames_available ?? run.frameCount,
      knownLookup: run.summary.known_lookup ?? null,
      createdAt: run.createdAt,
    },
    notice: CANDIDATE_NOTICE,
    candidates: rows.map(({ scoreIforest, scoreLof, scoreRobust, ...row }) => ({
      ...row,
      evidence: {
        ...row.evidence,
        cutouts: Option.getOrElse(Schema.decodeUnknownOption(CandidateCutouts)(row.evidence.cutouts), () => ({
          available: false as const,
        })),
      },
      scores: { iforest: scoreIforest, lof: scoreLof, robust: scoreRobust },
    })),
  };
});
