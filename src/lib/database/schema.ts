import { sql } from "drizzle-orm";
import { check, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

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
  evidence: jsonb().default([]).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});
