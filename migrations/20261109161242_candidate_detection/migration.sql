CREATE TABLE "atlas_candidates" (
	"id" uuid PRIMARY KEY,
	"run_id" uuid NOT NULL,
	"candidate_key" text NOT NULL,
	"region_id" text NOT NULL,
	"grid_id" text NOT NULL,
	"status" text NOT NULL,
	"priority" text NOT NULL,
	"ranker" text NOT NULL,
	"anomaly_score" double precision NOT NULL,
	"score_iforest" double precision NOT NULL,
	"score_lof" double precision NOT NULL,
	"score_robust" double precision NOT NULL,
	"motion_significance" double precision NOT NULL,
	"chi2_dof" double precision NOT NULL,
	"detection_count" bigint NOT NULL,
	"reference_ra" double precision NOT NULL,
	"reference_dec" double precision NOT NULL,
	"reference_epoch" timestamp with time zone NOT NULL,
	"vx_arcsec_hr" double precision NOT NULL,
	"vy_arcsec_hr" double precision NOT NULL,
	"speed_arcsec_hr" double precision NOT NULL,
	"evidence" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "atlas_candidates_status_check" CHECK ("status" in ('insufficient_evidence', 'artifact_suspect', 'known_object_match', 'eligible_for_review')),
	CONSTRAINT "atlas_candidates_priority_check" CHECK ("priority" in ('high', 'medium', 'low'))
);
--> statement-breakpoint
CREATE TABLE "atlas_candidate_runs" (
	"id" uuid PRIMARY KEY,
	"region_id" text NOT NULL,
	"grid_id" text NOT NULL,
	"algorithm_version" text NOT NULL,
	"ranker" text NOT NULL,
	"frame_hash" text NOT NULL,
	"frame_count" bigint NOT NULL,
	"status" text NOT NULL,
	"summary" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "atlas_candidate_runs_status_check" CHECK ("status" in ('complete', 'failed'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "atlas_candidates_run_key_idx" ON "atlas_candidates" ("run_id","candidate_key");--> statement-breakpoint
CREATE INDEX "atlas_candidates_catalog_idx" ON "atlas_candidates" ("grid_id","status","priority");--> statement-breakpoint
CREATE INDEX "atlas_candidates_key_idx" ON "atlas_candidates" ("candidate_key");--> statement-breakpoint
CREATE INDEX "atlas_candidate_runs_grid_idx" ON "atlas_candidate_runs" ("grid_id","status","created_at");--> statement-breakpoint
ALTER TABLE "atlas_candidates" ADD CONSTRAINT "atlas_candidates_run_id_atlas_candidate_runs_id_fkey" FOREIGN KEY ("run_id") REFERENCES "atlas_candidate_runs"("id") ON DELETE CASCADE;