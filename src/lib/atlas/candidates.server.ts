import { sql } from "drizzle-orm";
import { Effect, Schema } from "effect";

import { Database, query } from "#/lib/database/database.server";
import { Timestamp } from "#/lib/manifest";

import {
  CANDIDATE_KEY_PATTERN,
  CANDIDATE_NOTICE,
  CandidateDetail,
  CandidateEvidence,
  CandidateFilter,
  CandidatePriority,
  CandidateStatus,
  CandidateSummary,
} from "./candidates";
import { AtlasDataError } from "./errors";
import { Uuid } from "./selection";

const LIMIT = 200;

// Each pipeline run writes its candidates in one transaction; readers use the newest complete run per grid.
const latestRuns = sql`(SELECT DISTINCT ON (grid_id) id, created_at FROM atlas_candidate_runs WHERE status = 'complete' ORDER BY grid_id, created_at DESC, id DESC)`;
const stamp = (column: string) => sql.raw(`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`);

const SummaryRow = Schema.Struct({
  id: Schema.String,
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
  evidence: CandidateEvidence,
  runAt: Timestamp,
});

const summaryColumns = sql`c.candidate_key as id, c.region_id as region, c.grid_id as grid, c.status, c.priority, c.ranker,
  c.anomaly_score as "anomalyScore", c.motion_significance as "motionSignificance", c.chi2_dof as "chi2Dof",
  c.detection_count::int as "detectionCount", c.reference_ra as ra, c.reference_dec as dec,
  c.speed_arcsec_hr as "speedArcsecHr", c.evidence, ${stamp("r.created_at")} as "runAt"`;

const priorityOrder = sql`CASE c.priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END`;

const toSummary = (row: typeof SummaryRow.Type): CandidateSummary => ({
  id: row.id,
  region: row.region,
  grid: row.grid,
  status: row.status,
  priority: row.priority,
  ranker: row.ranker,
  anomalyScore: row.anomalyScore,
  motionSignificance: row.motionSignificance,
  chi2Dof: row.chi2Dof,
  detectionCount: row.detectionCount,
  ra: row.ra,
  dec: row.dec,
  speedArcsecHr: row.speedArcsecHr,
  knownName: row.evidence.known_match.name,
  explanation: row.evidence.explanation,
  runAt: row.runAt,
});

export const decodeCandidateFilter = (value: unknown) =>
  Schema.decodeUnknownEffect(CandidateFilter)(
    Object.fromEntries(Object.entries(value as object).filter(([, v]) => v)),
  ).pipe(Effect.mapError(() => new AtlasDataError({ message: "Invalid candidate filter.", status: 400 })));

export const getCandidates = Effect.fn("getCandidates")(function* (
  filter: CandidateFilter = {},
): Effect.fn.Return<CandidateSummary[], AtlasDataError, Database> {
  let where = sql`WHERE true`;
  if (filter.region) where = sql`${where} AND c.region_id = ${filter.region}`;
  if (filter.grid) where = sql`${where} AND c.grid_id = ${filter.grid}`;
  if (filter.status) where = sql`${where} AND c.status = ${filter.status}`;
  if (filter.priority) where = sql`${where} AND c.priority = ${filter.priority}`;
  const rows = yield* query(
    sql`SELECT ${summaryColumns} FROM atlas_candidates c JOIN ${latestRuns} r ON r.id = c.run_id ${where}
      ORDER BY ${priorityOrder}, c.anomaly_score DESC, c.candidate_key LIMIT ${LIMIT}`,
    SummaryRow,
  );
  return rows.map(toSummary);
});

export const getCandidate = Effect.fn("getCandidate")(function* (
  id: string,
): Effect.fn.Return<CandidateDetail, AtlasDataError, Database> {
  if (!CANDIDATE_KEY_PATTERN.test(id))
    return yield* new AtlasDataError({ message: "This candidate was not found.", status: 404 });
  const DetailRow = Schema.Struct({
    ...SummaryRow.fields,
    scoreIforest: Schema.Finite,
    scoreLof: Schema.Finite,
    scoreRobust: Schema.Finite,
    vx: Schema.Finite,
    vy: Schema.Finite,
    referenceEpoch: Timestamp,
  });
  const [row] = yield* query(
    sql`SELECT ${summaryColumns}, c.score_iforest as "scoreIforest", c.score_lof as "scoreLof",
      c.score_robust as "scoreRobust", c.vx_arcsec_hr as vx, c.vy_arcsec_hr as vy,
      ${stamp("c.reference_epoch")} as "referenceEpoch"
      FROM atlas_candidates c JOIN ${latestRuns} r ON r.id = c.run_id WHERE c.candidate_key = ${id} LIMIT 1`,
    DetailRow,
  );
  if (!row) return yield* new AtlasDataError({ message: "This candidate was not found.", status: 404 });
  const frames = yield* query(
    sql`WITH preferred AS (
      SELECT DISTINCT ON (source_id) * FROM atlas_observations WHERE status = 'published' AND grid_id = ${row.grid}
      ORDER BY source_id, processing_order DESC, created_at DESC, id DESC
    )
    SELECT id, ${stamp("observed_at")} as "observedAt", (metadata->'image'->>'width')::int as width,
      (metadata->'image'->>'height')::int as height FROM preferred ORDER BY observed_at, id`,
    Schema.Struct({ id: Uuid, observedAt: Timestamp, width: Schema.Int, height: Schema.Int }),
  );
  if (!frames.length)
    return yield* new AtlasDataError({ message: "This candidate's observations are unavailable.", status: 404 });
  return {
    ...toSummary(row),
    scores: { iforest: row.scoreIforest, lof: row.scoreLof, robust: row.scoreRobust },
    velocity: { vxArcsecHr: row.vx, vyArcsecHr: row.vy },
    referenceEpoch: row.referenceEpoch,
    evidence: row.evidence,
    frames: frames.map((frame) => ({ id: frame.id, observedAt: frame.observedAt })),
    image: { width: frames[0].width, height: frames[0].height },
    notice: CANDIDATE_NOTICE,
  };
});
