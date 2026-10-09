CREATE TABLE "atlas_sources" (
	"id" uuid PRIMARY KEY,
	"atlas_version" text NOT NULL,
	"source_id" text NOT NULL,
	"processing_version" text NOT NULL,
	"observed_at" timestamp with time zone NOT NULL,
	"metadata" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sky_bookmarks" (
	"id" text PRIMARY KEY,
	"name" text NOT NULL,
	"position" jsonb NOT NULL,
	"display_order" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sky_comparisons" (
	"id" uuid PRIMARY KEY,
	"atlas_version" text NOT NULL,
	"freq" text NOT NULL,
	"mosaic_a" uuid NOT NULL,
	"mosaic_b" uuid NOT NULL,
	"object_prefix" text NOT NULL,
	"metadata" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sky_comparison_pair_check" CHECK ("mosaic_a" <> "mosaic_b")
);
--> statement-breakpoint
CREATE TABLE "sky_mosaics" (
	"id" uuid PRIMARY KEY,
	"atlas_version" text NOT NULL,
	"freq" text NOT NULL,
	"week_start" timestamp with time zone NOT NULL,
	"week_end" timestamp with time zone NOT NULL,
	"object_key" text NOT NULL,
	"metadata" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sky_mosaic_week_check" CHECK ("week_end" = "week_start" + interval '7 days')
);
--> statement-breakpoint
CREATE UNIQUE INDEX "atlas_source_revision_idx" ON "atlas_sources" ("atlas_version","source_id","processing_version");--> statement-breakpoint
CREATE INDEX "sky_comparison_catalog_idx" ON "sky_comparisons" ("atlas_version","freq");--> statement-breakpoint
CREATE INDEX "sky_mosaic_week_idx" ON "sky_mosaics" ("atlas_version","freq","week_start");--> statement-breakpoint
ALTER TABLE "sky_comparisons" ADD CONSTRAINT "sky_comparisons_mosaic_a_sky_mosaics_id_fkey" FOREIGN KEY ("mosaic_a") REFERENCES "sky_mosaics"("id");--> statement-breakpoint
ALTER TABLE "sky_comparisons" ADD CONSTRAINT "sky_comparisons_mosaic_b_sky_mosaics_id_fkey" FOREIGN KEY ("mosaic_b") REFERENCES "sky_mosaics"("id");