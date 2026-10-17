CREATE TABLE "atlas_snapshots" (
	"id" uuid PRIMARY KEY,
	"atlas_version" text NOT NULL,
	"freq" text NOT NULL,
	"cutoff_at" timestamp with time zone NOT NULL,
	"object_prefix" text NOT NULL,
	"metadata" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "atlas_snapshot_catalog_idx" ON "atlas_snapshots" ("atlas_version","freq","cutoff_at");