import { sql } from "drizzle-orm";
import { Effect, Option, Schema } from "effect";

import { type Database, query } from "#/lib/database/database.server";
import { DataError } from "#/lib/errors";
import { Timestamp } from "#/lib/manifest";

import {
  CANDIDATE_NOTICE,
  CandidateCutouts,
  CandidateEvidence,
  CandidateKey,
  CandidatePriority,
  CandidateRunStatus,
  CandidateStatus,
  type RegionCandidates,
} from "./candidates";
import { Uuid } from "./selection";

const LIMIT = 200;
const stamp = (column: string) => sql.raw(`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`);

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
      JOIN atlas_candidates c ON c.run_id=r.id
      JOIN atlas_snapshots s ON g.snapshot_ids ? s.id::text
      WHERE g.id=${generation}::uuid AND g.request_id=${requestId}::uuid AND jsonb_array_length(g.snapshot_ids)>0
        AND c.candidate_key=${candidateId} AND c.evidence->'cutouts'->>'available'='true'`,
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
  if (row.key !== suffix && row.key !== `regions/${row.region}/${suffix}`)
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
  yield* Schema.decodeUnknownEffect(Uuid)(requestId).pipe(
    Effect.mapError(() => new DataError({ message: "Invalid region request ID.", status: 400 })),
  );
  if (snapshotId)
    yield* Schema.decodeUnknownEffect(Uuid)(snapshotId).pipe(
      Effect.mapError(() => new DataError({ message: "Invalid snapshot ID.", status: 400 })),
    );
  const snapshot = snapshotId || null;
  const [generation] = yield* query(
    sql`SELECT g.id FROM atlas_region_requests r JOIN atlas_region_generations g ON g.request_id=r.id
      WHERE r.id=${requestId}::uuid AND (
        (${snapshot}::text IS NULL AND g.id=r.published_generation_id)
        OR (${snapshot}::text IS NOT NULL AND g.snapshot_ids ? lower(${snapshot}::text)))
      ORDER BY (g.id=r.published_generation_id) DESC, g.created_at DESC, g.id DESC LIMIT 1`,
    Schema.Struct({ id: Uuid }),
  );
  if (!generation) return yield* new DataError({ message: "This region has no published analysis.", status: 404 });
  const [run] = yield* query(
    sql`SELECT id, generation_id AS generation, status, algorithm_version AS "algorithmVersion", ranker,
      frame_count AS "frameCount", ${stamp("created_at")} AS "createdAt", summary
      FROM atlas_candidate_runs WHERE generation_id=${generation.id}::uuid AND request_id=${requestId}::uuid`,
    RunRow,
  );
  if (!run) return { run: null, notice: CANDIDATE_NOTICE, candidates: [] };
  const rows = yield* query(
    sql`SELECT candidate_key AS id, status, priority, ranker, anomaly_score AS "anomalyScore",
      rank_percentile AS "rankPercentile", score_iforest AS "scoreIforest", score_lof AS "scoreLof",
      score_robust AS "scoreRobust", motion_significance AS "motionSignificance", chi2_dof AS "chi2Dof",
      detection_count AS "detectionCount", reference_ra AS ra, reference_dec AS dec,
      ${stamp("reference_epoch")} AS "referenceEpoch", speed_arcsec_hr AS "speedArcsecHr", evidence
      FROM atlas_candidates WHERE run_id=${run.id}::uuid
      ORDER BY CASE priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, anomaly_score DESC, candidate_key
      LIMIT ${LIMIT}`,
    CandidateRow,
  );
  return {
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
