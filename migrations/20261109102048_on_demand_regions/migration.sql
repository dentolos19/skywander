CREATE TABLE "atlas_regions" (
	"id" uuid PRIMARY KEY,
	"geometry_hash" text NOT NULL UNIQUE,
	"geometry" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "atlas_region_generations" (
	"id" uuid PRIMARY KEY,
	"request_id" uuid NOT NULL,
	"snapshot_ids" jsonb DEFAULT '[]' NOT NULL,
	"inventory_fingerprint" text NOT NULL,
	"evidence" jsonb DEFAULT '[]' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "atlas_region_requests" (
	"id" uuid PRIMARY KEY,
	"region_id" uuid NOT NULL,
	"request_hash" text NOT NULL UNIQUE,
	"parameters" jsonb NOT NULL,
	"state" text DEFAULT 'queued' NOT NULL,
	"counts" jsonb DEFAULT '{}' NOT NULL,
	"inventory" jsonb,
	"lease_token" uuid,
	"lease_expires_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_generation_id" uuid,
	"attempt_history" jsonb DEFAULT '[]' NOT NULL,
	CONSTRAINT "atlas_region_requests_state_check" CHECK ("state" in ('queued', 'discovering', 'reading', 'processing', 'publishing', 'ready', 'empty', 'failed', 'limited'))
);
--> statement-breakpoint
CREATE INDEX "atlas_region_requests_queue_idx" ON "atlas_region_requests" ("state","created_at");--> statement-breakpoint
ALTER TABLE "atlas_region_generations" ADD CONSTRAINT "atlas_region_generations_XxSeXlhAJKZA_fkey" FOREIGN KEY ("request_id") REFERENCES "atlas_region_requests"("id");--> statement-breakpoint
ALTER TABLE "atlas_region_requests" ADD CONSTRAINT "atlas_region_requests_region_id_atlas_regions_id_fkey" FOREIGN KEY ("region_id") REFERENCES "atlas_regions"("id");