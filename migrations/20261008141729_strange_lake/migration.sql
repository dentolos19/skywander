CREATE TABLE "sky" (
	"id" uuid PRIMARY KEY,
	"region_id" text NOT NULL,
	"grid_id" text NOT NULL,
	"freq" text NOT NULL,
	"observed_at" timestamp with time zone NOT NULL,
	"observation_id" text NOT NULL,
	"source_id" text NOT NULL,
	"detector" text NOT NULL,
	"collection" text NOT NULL,
	"processing_version" text NOT NULL,
	"processing_order" bigint NOT NULL,
	"status" text NOT NULL,
	"source_url" text NOT NULL,
	"source_key" text,
	"aligned_key" text,
	"preview_key" text,
	"metadata" jsonb NOT NULL,
	"rejection_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sky_status_check" CHECK ("status" in ('published', 'rejected')),
	CONSTRAINT "sky_assets_check" CHECK (("status" = 'published' and "source_key" is not null and "aligned_key" is not null and "preview_key" is not null and "rejection_reason" is null) or ("status" = 'rejected' and "source_key" is null and "aligned_key" is null and "preview_key" is null and "rejection_reason" is not null))
);
--> statement-breakpoint
CREATE INDEX "sky_catalog_idx" ON "sky" ("region_id","freq","grid_id","status","observed_at");--> statement-breakpoint
CREATE UNIQUE INDEX "sky_product_idx" ON "sky" ("grid_id","source_id","processing_version");