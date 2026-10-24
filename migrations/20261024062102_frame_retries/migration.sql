CREATE TABLE "atlas_frame_retries" (
	"id" uuid PRIMARY KEY,
	"grid_id" text NOT NULL,
	"coverage_count" bigint NOT NULL
);
--> statement-breakpoint
CREATE INDEX "atlas_frame_retries_grid_idx" ON "atlas_frame_retries" ("grid_id");