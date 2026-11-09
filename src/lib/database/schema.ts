import { sql } from "drizzle-orm";
import { bigint, check, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import type { AtlasMetadata } from "#/lib/atlas/types";

export const atlasObservation = pgTable(
  "atlas_observations",
  {
    id: uuid().primaryKey(),
    regionId: text("region_id").notNull(),
    gridId: text("grid_id").notNull(),
    freq: text().notNull(),
    observedAt: timestamp("observed_at", { withTimezone: true, mode: "string" }).notNull(),
    observationId: text("observation_id").notNull(),
    sourceId: text("source_id").notNull(),
    detector: text().notNull(),
    collection: text().notNull(),
    processingVersion: text("processing_version").notNull(),
    processingOrder: bigint("processing_order", { mode: "number" }).notNull(),
    status: text({ enum: ["published", "rejected"] }).notNull(),
    sourceUrl: text("source_url").notNull(),
    sourceKey: text("source_key"),
    alignedKey: text("aligned_key"),
    previewKey: text("preview_key"),
    metadata: jsonb().$type<AtlasMetadata>().notNull(),
    rejectionReason: text("rejection_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("atlas_observations_catalog_idx").on(
      table.regionId,
      table.freq,
      table.gridId,
      table.status,
      table.observedAt,
    ),
    uniqueIndex("atlas_observations_product_idx").on(table.gridId, table.sourceId, table.processingVersion),
    check("atlas_observations_status_check", sql`${table.status} in ('published', 'rejected')`),
    check(
      "atlas_observations_assets_check",
      sql`(${table.status} = 'published' and ${table.sourceKey} is not null and ${table.alignedKey} is not null and ${table.previewKey} is not null and ${table.rejectionReason} is null) or (${table.status} = 'rejected' and ${table.sourceKey} is null and ${table.alignedKey} is null and ${table.previewKey} is null and ${table.rejectionReason} is not null)`,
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

export const atlasFrameRetries = pgTable(
  "atlas_frame_retries",
  {
    id: uuid().primaryKey(),
    gridId: text("grid_id").notNull(),
    coverageCount: bigint("coverage_count", { mode: "number" }).notNull(),
  },
  (table) => [index("atlas_frame_retries_grid_idx").on(table.gridId)],
);

export const atlasDiscoveryWindow = pgTable("atlas_discovery_windows", {
  id: text().primaryKey(),
  rows: jsonb().notNull(),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).defaultNow().notNull(),
});

export const atlasRefresh = pgTable("atlas_refreshes", {
  id: text().primaryKey(),
  cutoff: timestamp({ withTimezone: true }).notNull(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
});

export const atlasMosaic = pgTable(
  "atlas_mosaics",
  {
    id: uuid().primaryKey(),
    atlasVersion: text("atlas_version").notNull(),
    freq: text().notNull(),
    weekStart: timestamp("week_start", { withTimezone: true, mode: "string" }).notNull(),
    weekEnd: timestamp("week_end", { withTimezone: true, mode: "string" }).notNull(),
    objectKey: text("object_key").notNull(),
    metadata: jsonb().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("atlas_mosaic_week_idx").on(table.atlasVersion, table.freq, table.weekStart),
    check("atlas_mosaic_week_check", sql`${table.weekEnd} = ${table.weekStart} + interval '7 days'`),
  ],
);

export const atlasComparison = pgTable(
  "atlas_comparisons",
  {
    id: uuid().primaryKey(),
    atlasVersion: text("atlas_version").notNull(),
    freq: text().notNull(),
    mosaicA: uuid("mosaic_a")
      .notNull()
      .references(() => atlasMosaic.id),
    mosaicB: uuid("mosaic_b")
      .notNull()
      .references(() => atlasMosaic.id),
    objectPrefix: text("object_prefix").notNull(),
    metadata: jsonb().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("atlas_comparison_catalog_idx").on(table.atlasVersion, table.freq),
    check("atlas_comparison_pair_check", sql`${table.mosaicA} <> ${table.mosaicB}`),
  ],
);

export const atlasBookmark = pgTable("atlas_bookmarks", {
  id: text().primaryKey(),
  name: text().notNull(),
  position: jsonb().$type<{ ra: number; dec: number; fov: number }>().notNull(),
  displayOrder: bigint("display_order", { mode: "number" }).notNull(),
});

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
