import { sql } from "drizzle-orm";
import {
  check,
  customType,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const spherexRelease = pgTable("spherex_releases", {
  release: text().primaryKey(),
  listedAt: timestamp("listed_at", { withTimezone: true }),
});

export const spherexPartition = pgTable("spherex_partitions", {
  prefix: text().primaryKey(),
  release: text()
    .notNull()
    .references(() => spherexRelease.release),
  publishedScan: uuid("published_scan"),
  scanning: uuid(),
  cursor: text(),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
  error: text(),
});

const skyBox = customType<{ data: string }>({ dataType: () => "box" });
export const spherexObservation = pgTable(
  "spherex_observations",
  {
    scan: uuid().notNull(),
    key: text().notNull(),
    partition: text()
      .notNull()
      .references(() => spherexPartition.prefix),
    etag: text().notNull(),
    bytes: integer().notNull(),
    detector: integer().notNull(),
    observedAt: timestamp("observed_at", { withTimezone: true }).notNull(),
    emMin: doublePrecision("em_min").notNull(),
    emMax: doublePrecision("em_max").notNull(),
    x: doublePrecision().notNull(),
    y: doublePrecision().notNull(),
    z: doublePrecision().notNull(),
    radius: doublePrecision().notNull(),
    chord: doublePrecision().notNull(),
    skyBounds: skyBox("sky_bounds").generatedAlwaysAs(sql`box(point(x-chord,y-chord),point(x+chord,y+chord))`),
    metadata: jsonb().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.scan, t.key] }),
    index("spherex_observations_sky_idx").using("gist", t.skyBounds),
    index("spherex_observations_time_idx").on(t.observedAt, t.detector),
    index("spherex_observations_partition_idx").on(t.partition, t.scan),
    check(
      "spherex_observations_bounds",
      sql`${t.radius} between 0 and 5 and ${t.x} between -1 and 1 and ${t.y} between -1 and 1 and ${t.z} between -1 and 1 and ${t.emMin}>0 and ${t.emMax}>=${t.emMin} and ${t.detector} between 1 and 6`,
    ),
  ],
);

export const atlasSources = pgTable(
  "atlas_sources",
  {
    id: uuid().primaryKey(),
    atlasVersion: text("atlas_version").notNull(),
    sourceId: text("source_id").notNull(),
    processingVersion: text("processing_version").notNull(),
    observedAt: timestamp("observed_at", { withTimezone: true, mode: "string" }).notNull(),
    metadata: jsonb().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex("atlas_source_revision_idx").on(table.atlasVersion, table.sourceId, table.processingVersion)],
);

export const atlasSnapshot = pgTable(
  "atlas_snapshots",
  {
    id: uuid().primaryKey(),
    atlasVersion: text("atlas_version").notNull(),
    freq: text().notNull(),
    cutoffAt: timestamp("cutoff_at", { withTimezone: true, mode: "string" }).notNull(),
    objectPrefix: text("object_prefix").notNull(),
    metadata: jsonb().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("atlas_snapshot_catalog_idx").on(table.atlasVersion, table.freq, table.cutoffAt)],
);

export const atlasRegion = pgTable("atlas_regions", {
  id: uuid().primaryKey(),
  geometryHash: text("geometry_hash").notNull().unique(),
  geometry: jsonb().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const atlasRegionRequest = pgTable(
  "atlas_region_requests",
  {
    id: uuid().primaryKey(),
    regionId: uuid("region_id")
      .notNull()
      .references(() => atlasRegion.id),
    requestHash: text("request_hash").notNull().unique(),
    parameters: jsonb().notNull(),
    state: text().default("queued").notNull(),
    counts: jsonb().default({}).notNull(),
    inventory: jsonb(),
    leaseToken: uuid("lease_token"),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
    attempts: integer().default(0).notNull(),
    error: text(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    publishedGenerationId: uuid("published_generation_id"),
    attemptHistory: jsonb("attempt_history").default([]).notNull(),
  },
  (table) => [
    index("atlas_region_requests_queue_idx").on(table.state, table.createdAt),
    check(
      "atlas_region_requests_state_check",
      sql`${table.state} in ('queued', 'discovering', 'reading', 'processing', 'publishing', 'ready', 'empty', 'failed', 'limited', 'canceled')`,
    ),
  ],
);

export const atlasRegionGeneration = pgTable("atlas_region_generations", {
  id: uuid().primaryKey(),
  requestId: uuid("request_id")
    .notNull()
    .references(() => atlasRegionRequest.id),
  snapshotIds: jsonb("snapshot_ids").default([]).notNull(),
  inventoryFingerprint: text("inventory_fingerprint").notNull(),
  inventory: jsonb(),
  evidence: jsonb().default([]).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const atlasProductRequest = pgTable(
  "atlas_product_requests",
  {
    id: uuid().primaryKey(),
    requestHash: text("request_hash").notNull().unique(),
    kind: text().notNull(),
    version: text().notNull(),
    parameters: jsonb().notNull(),
    state: text().default("queued").notNull(),
    counts: jsonb().default({}).notNull(),
    inventory: jsonb(),
    result: jsonb(),
    objectPrefix: text("object_prefix"),
    assets: jsonb().default([]).notNull(),
    leaseToken: uuid("lease_token"),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
    attempts: integer().default(0).notNull(),
    error: text(),
    attemptHistory: jsonb("attempt_history").default([]).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("atlas_product_requests_queue_idx").on(table.state, table.createdAt),
    index("atlas_product_requests_candidate_idx")
      .on(sql`(${table.parameters}->>'request_id')`, sql`(${table.parameters}->>'generation_id')`, table.createdAt)
      .where(sql`${table.kind}='candidates'`),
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

// Legacy preview runs and separately requested candidate searches share the same evidence contract.
export const atlasCandidateRun = pgTable(
  "atlas_candidate_runs",
  {
    id: uuid().primaryKey(),
    requestId: uuid("request_id")
      .notNull()
      .references(() => atlasRegionRequest.id),
    generationId: uuid("generation_id")
      .notNull()
      .references(() => atlasRegionGeneration.id),
    productId: uuid("product_id")
      .unique()
      .references(() => atlasProductRequest.id),
    algorithmVersion: text("algorithm_version").notNull(),
    ranker: text().notNull(),
    frameHash: text("frame_hash").notNull(),
    frameCount: integer("frame_count").notNull(),
    status: text().notNull(),
    summary: jsonb().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("atlas_candidate_runs_legacy_generation_idx")
      .on(table.generationId)
      .where(sql`${table.productId} is null`),
    index("atlas_candidate_runs_request_idx").on(table.requestId, table.createdAt),
    check("atlas_candidate_runs_status_check", sql`${table.status} in ('complete', 'incomplete', 'skipped', 'failed')`),
  ],
);

export const atlasCandidate = pgTable(
  "atlas_candidates",
  {
    id: uuid().primaryKey(),
    runId: uuid("run_id")
      .notNull()
      .references(() => atlasCandidateRun.id, { onDelete: "cascade" }),
    candidateKey: text("candidate_key").notNull(),
    status: text().notNull(),
    priority: text().notNull(),
    ranker: text().notNull(),
    anomalyScore: doublePrecision("anomaly_score").notNull(),
    scoreIforest: doublePrecision("score_iforest").notNull(),
    scoreLof: doublePrecision("score_lof").notNull(),
    scoreRobust: doublePrecision("score_robust").notNull(),
    rankPercentile: doublePrecision("rank_percentile").notNull(),
    motionSignificance: doublePrecision("motion_significance").notNull(),
    chi2Dof: doublePrecision("chi2_dof").notNull(),
    detectionCount: integer("detection_count").notNull(),
    referenceRa: doublePrecision("reference_ra").notNull(),
    referenceDec: doublePrecision("reference_dec").notNull(),
    referenceEpoch: timestamp("reference_epoch", { withTimezone: true, mode: "string" }).notNull(),
    vxArcsecHr: doublePrecision("vx_arcsec_hr").notNull(),
    vyArcsecHr: doublePrecision("vy_arcsec_hr").notNull(),
    speedArcsecHr: doublePrecision("speed_arcsec_hr").notNull(),
    evidence: jsonb().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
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
