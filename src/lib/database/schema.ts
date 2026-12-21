import { sql } from "drizzle-orm";
import { check, index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

// Timestamps are UTC ISO 8601 text with milliseconds, the format of `Date.prototype.toISOString`, so they sort and
// compare as text. Raw SQL writes the same format with this expression.
export const now = sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`;

const timestamp = (name: string) => text(name);
const json = (name: string) => text(name, { mode: "json" });

export const spherexRelease = sqliteTable("spherex_releases", {
  release: text().primaryKey(),
  listedAt: timestamp("listed_at"),
});

export const spherexPartition = sqliteTable("spherex_partitions", {
  prefix: text().primaryKey(),
  release: text()
    .notNull()
    .references(() => spherexRelease.release),
  publishedScan: text("published_scan"),
  scanning: text(),
  cursor: text(),
  updatedAt: timestamp("updated_at"),
  error: text(),
});

// The sky bounds live in the `spherex_observation_bounds` R*Tree, keyed by `id` and kept in step by triggers. `id`
// is an explicit integer primary key because SQLite may renumber an implicit rowid. See the bounds migration.
export const spherexObservation = sqliteTable(
  "spherex_observations",
  {
    id: integer().primaryKey(),
    scan: text().notNull(),
    key: text().notNull(),
    partition: text()
      .notNull()
      .references(() => spherexPartition.prefix),
    etag: text().notNull(),
    bytes: integer().notNull(),
    detector: integer().notNull(),
    observedAt: timestamp("observed_at").notNull(),
    emMin: real("em_min").notNull(),
    emMax: real("em_max").notNull(),
    x: real().notNull(),
    y: real().notNull(),
    z: real().notNull(),
    radius: real().notNull(),
    chord: real().notNull(),
    metadata: json("metadata").notNull(),
  },
  (t) => [
    uniqueIndex("spherex_observations_scan_key_idx").on(t.scan, t.key),
    index("spherex_observations_time_idx").on(t.observedAt, t.detector),
    index("spherex_observations_partition_idx").on(t.partition, t.scan),
    check(
      "spherex_observations_bounds",
      sql`${t.radius} between 0 and 5 and ${t.x} between -1 and 1 and ${t.y} between -1 and 1 and ${t.z} between -1 and 1 and ${t.emMin}>0 and ${t.emMax}>=${t.emMin} and ${t.detector} between 1 and 6`,
    ),
  ],
);

export const atlasSources = sqliteTable(
  "atlas_sources",
  {
    id: text().primaryKey(),
    atlasVersion: text("atlas_version").notNull(),
    sourceId: text("source_id").notNull(),
    processingVersion: text("processing_version").notNull(),
    observedAt: timestamp("observed_at").notNull(),
    metadata: json("metadata").notNull(),
    createdAt: timestamp("created_at").default(now).notNull(),
  },
  (table) => [uniqueIndex("atlas_source_revision_idx").on(table.atlasVersion, table.sourceId, table.processingVersion)],
);

export const atlasSnapshot = sqliteTable(
  "atlas_snapshots",
  {
    id: text().primaryKey(),
    atlasVersion: text("atlas_version").notNull(),
    freq: text().notNull(),
    cutoffAt: timestamp("cutoff_at").notNull(),
    objectPrefix: text("object_prefix").notNull(),
    metadata: json("metadata").notNull(),
    createdAt: timestamp("created_at").default(now).notNull(),
  },
  (table) => [index("atlas_snapshot_catalog_idx").on(table.atlasVersion, table.freq, table.cutoffAt)],
);

export const atlasRegion = sqliteTable("atlas_regions", {
  id: text().primaryKey(),
  geometryHash: text("geometry_hash").notNull().unique(),
  geometry: json("geometry").notNull(),
  createdAt: timestamp("created_at").default(now).notNull(),
});

export const atlasRegionRequest = sqliteTable(
  "atlas_region_requests",
  {
    id: text().primaryKey(),
    regionId: text("region_id")
      .notNull()
      .references(() => atlasRegion.id),
    requestHash: text("request_hash").notNull().unique(),
    parameters: json("parameters").notNull(),
    state: text().default("queued").notNull(),
    counts: json("counts")
      .default(sql`'{}'`)
      .notNull(),
    inventory: json("inventory"),
    leaseToken: text("lease_token"),
    leaseExpiresAt: timestamp("lease_expires_at"),
    attempts: integer().default(0).notNull(),
    error: text(),
    createdAt: timestamp("created_at").default(now).notNull(),
    updatedAt: timestamp("updated_at").default(now).notNull(),
    publishedGenerationId: text("published_generation_id"),
    attemptHistory: json("attempt_history")
      .default(sql`'[]'`)
      .notNull(),
  },
  (table) => [
    index("atlas_region_requests_queue_idx").on(table.state, table.createdAt),
    check(
      "atlas_region_requests_state_check",
      sql`${table.state} in ('queued', 'discovering', 'reading', 'processing', 'publishing', 'ready', 'empty', 'failed', 'limited', 'canceled')`,
    ),
  ],
);

export const atlasRegionGeneration = sqliteTable(
  "atlas_region_generations",
  {
    id: text().primaryKey(),
    requestId: text("request_id")
      .notNull()
      .references(() => atlasRegionRequest.id),
    snapshotIds: json("snapshot_ids")
      .default(sql`'[]'`)
      .notNull(),
    inventoryFingerprint: text("inventory_fingerprint").notNull(),
    inventory: json("inventory"),
    evidence: json("evidence")
      .default(sql`'[]'`)
      .notNull(),
    createdAt: timestamp("created_at").default(now).notNull(),
  },
  // Region reads join generations by request and take the newest first.
  (table) => [index("atlas_region_generations_request_idx").on(table.requestId, sql`${table.createdAt} DESC`)],
);

export const atlasProductRequest = sqliteTable(
  "atlas_product_requests",
  {
    id: text().primaryKey(),
    requestHash: text("request_hash").notNull().unique(),
    kind: text().notNull(),
    version: text().notNull(),
    parameters: json("parameters").notNull(),
    state: text().default("queued").notNull(),
    counts: json("counts")
      .default(sql`'{}'`)
      .notNull(),
    inventory: json("inventory"),
    result: json("result"),
    objectPrefix: text("object_prefix"),
    assets: json("assets")
      .default(sql`'[]'`)
      .notNull(),
    leaseToken: text("lease_token"),
    leaseExpiresAt: timestamp("lease_expires_at"),
    attempts: integer().default(0).notNull(),
    error: text(),
    attemptHistory: json("attempt_history")
      .default(sql`'[]'`)
      .notNull(),
    createdAt: timestamp("created_at").default(now).notNull(),
    updatedAt: timestamp("updated_at").default(now).notNull(),
  },
  (table) => [
    index("atlas_product_requests_queue_idx").on(table.state, table.createdAt),
    index("atlas_product_requests_candidate_idx")
      .on(
        sql`json_extract(${table.parameters},'$.request_id')`,
        sql`json_extract(${table.parameters},'$.generation_id')`,
        table.createdAt,
      )
      .where(sql`${table.kind}='candidates'`),
    // The product list skips candidates and shows the most recently updated first.
    index("atlas_product_requests_recent_idx")
      .on(sql`${table.updatedAt} DESC`, sql`${table.id} DESC`)
      .where(sql`${table.kind}<>'candidates'`),
    check("atlas_product_requests_kind_check", sql`${table.kind} in ('cube', 'rgb', 'difference', 'candidates')`),
    check(
      "atlas_product_requests_state_check",
      sql`${table.state} in ('queued', 'discovering', 'reading', 'processing', 'publishing', 'ready', 'empty', 'failed', 'limited', 'canceled')`,
    ),
    check(
      "atlas_product_requests_ready_check",
      sql`${table.state} <> 'ready' or (${table.result} is not null and ${table.objectPrefix} is not null)`,
    ),
  ],
);

// Exposure-only runs and separately requested candidate searches share the same evidence contract.
export const atlasCandidateRun = sqliteTable(
  "atlas_candidate_runs",
  {
    id: text().primaryKey(),
    requestId: text("request_id")
      .notNull()
      .references(() => atlasRegionRequest.id),
    generationId: text("generation_id")
      .notNull()
      .references(() => atlasRegionGeneration.id),
    productId: text("product_id")
      .unique()
      .references(() => atlasProductRequest.id),
    algorithmVersion: text("algorithm_version").notNull(),
    ranker: text().notNull(),
    frameHash: text("frame_hash").notNull(),
    frameCount: integer("frame_count").notNull(),
    status: text().notNull(),
    summary: json("summary").notNull(),
    createdAt: timestamp("created_at").default(now).notNull(),
  },
  (table) => [
    uniqueIndex("atlas_candidate_runs_legacy_generation_idx")
      .on(table.generationId)
      .where(sql`${table.productId} is null`),
    index("atlas_candidate_runs_request_idx").on(table.requestId, table.createdAt),
    check("atlas_candidate_runs_status_check", sql`${table.status} in ('complete', 'incomplete', 'skipped', 'failed')`),
  ],
);

export const atlasCandidate = sqliteTable(
  "atlas_candidates",
  {
    id: text().primaryKey(),
    runId: text("run_id")
      .notNull()
      .references(() => atlasCandidateRun.id, { onDelete: "cascade" }),
    candidateKey: text("candidate_key").notNull(),
    status: text().notNull(),
    priority: text().notNull(),
    ranker: text().notNull(),
    anomalyScore: real("anomaly_score").notNull(),
    scoreIforest: real("score_iforest").notNull(),
    scoreLof: real("score_lof").notNull(),
    scoreRobust: real("score_robust").notNull(),
    rankPercentile: real("rank_percentile").notNull(),
    motionSignificance: real("motion_significance").notNull(),
    chi2Dof: real("chi2_dof").notNull(),
    detectionCount: integer("detection_count").notNull(),
    referenceRa: real("reference_ra").notNull(),
    referenceDec: real("reference_dec").notNull(),
    referenceEpoch: timestamp("reference_epoch").notNull(),
    vxArcsecHr: real("vx_arcsec_hr").notNull(),
    vyArcsecHr: real("vy_arcsec_hr").notNull(),
    speedArcsecHr: real("speed_arcsec_hr").notNull(),
    evidence: json("evidence").notNull(),
    createdAt: timestamp("created_at").default(now).notNull(),
  },
  (table) => [
    uniqueIndex("atlas_candidates_run_key_idx").on(table.runId, table.candidateKey),
    index("atlas_candidates_run_priority_idx").on(table.runId, table.priority),
    check(
      "atlas_candidates_status_check",
      sql`${table.status} in ('insufficient_evidence', 'artifact_suspect', 'known_object_match', 'eligible_for_review')`,
    ),
    check("atlas_candidates_priority_check", sql`${table.priority} in ('high', 'medium', 'low')`),
  ],
);

// Replaces Postgres session advisory locks: a holder owns `key` while `expires_at` is in the future and renews it
// with its `token` before then. See decision 0112.
export const atlasLock = sqliteTable("atlas_locks", {
  key: text().primaryKey(),
  token: text().notNull(),
  expiresAt: timestamp("expires_at").notNull(),
});
