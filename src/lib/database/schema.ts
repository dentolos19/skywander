import { sql } from "drizzle-orm";
import { bigint, check, index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import type { SkyMetadata } from "#/lib/sky/types";

export const sky = pgTable(
  "sky",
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
    metadata: jsonb().$type<SkyMetadata>().notNull(),
    rejectionReason: text("rejection_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("sky_catalog_idx").on(table.regionId, table.freq, table.gridId, table.status, table.observedAt),
    uniqueIndex("sky_product_idx").on(table.gridId, table.sourceId, table.processingVersion),
    check("sky_status_check", sql`${table.status} in ('published', 'rejected')`),
    check(
      "sky_assets_check",
      sql`(${table.status} = 'published' and ${table.sourceKey} is not null and ${table.alignedKey} is not null and ${table.previewKey} is not null and ${table.rejectionReason} is null) or (${table.status} = 'rejected' and ${table.sourceKey} is null and ${table.alignedKey} is null and ${table.previewKey} is null and ${table.rejectionReason} is not null)`,
    ),
  ],
);
