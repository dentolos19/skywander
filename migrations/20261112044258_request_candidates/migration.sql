-- The fixed-region candidate tables may or may not exist: the on-demand branch never created them.
-- Their only known rows are synthetic demo data, so they are replaced rather than altered.
DROP TABLE IF EXISTS "atlas_candidates";--> statement-breakpoint
DROP TABLE IF EXISTS "atlas_candidate_runs";--> statement-breakpoint
CREATE TABLE "atlas_candidate_runs" (
	"id" uuid PRIMARY KEY,
	"request_id" uuid NOT NULL,
	"generation_id" uuid NOT NULL,
	"algorithm_version" text NOT NULL,
	"ranker" text NOT NULL,
	"frame_hash" text NOT NULL,
	"frame_count" integer NOT NULL,
	"status" text NOT NULL,
	"summary" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "atlas_candidate_runs_generation_id_key" UNIQUE("generation_id"),
	CONSTRAINT "atlas_candidate_runs_status_check" CHECK ("status" in ('complete', 'incomplete', 'skipped', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "atlas_candidates" (
	"id" uuid PRIMARY KEY,
	"run_id" uuid NOT NULL,
	"candidate_key" text NOT NULL,
	"status" text NOT NULL,
	"priority" text NOT NULL,
	"ranker" text NOT NULL,
	"anomaly_score" double precision NOT NULL,
	"score_iforest" double precision NOT NULL,
	"score_lof" double precision NOT NULL,
	"score_robust" double precision NOT NULL,
	"rank_percentile" double precision NOT NULL,
	"motion_significance" double precision NOT NULL,
	"chi2_dof" double precision NOT NULL,
	"detection_count" integer NOT NULL,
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
CREATE UNIQUE INDEX "atlas_candidates_run_key_idx" ON "atlas_candidates" ("run_id","candidate_key");--> statement-breakpoint
CREATE INDEX "atlas_candidates_run_priority_idx" ON "atlas_candidates" ("run_id","priority");--> statement-breakpoint
CREATE INDEX "atlas_candidate_runs_request_idx" ON "atlas_candidate_runs" ("request_id","created_at");--> statement-breakpoint
ALTER TABLE "atlas_candidate_runs" ADD CONSTRAINT "atlas_candidate_runs_request_id_atlas_region_requests_id_fkey" FOREIGN KEY ("request_id") REFERENCES "atlas_region_requests"("id");--> statement-breakpoint
ALTER TABLE "atlas_candidate_runs" ADD CONSTRAINT "atlas_candidate_runs_NQTLxvFX9zsG_fkey" FOREIGN KEY ("generation_id") REFERENCES "atlas_region_generations"("id");--> statement-breakpoint
ALTER TABLE "atlas_candidates" ADD CONSTRAINT "atlas_candidates_run_id_atlas_candidate_runs_id_fkey" FOREIGN KEY ("run_id") REFERENCES "atlas_candidate_runs"("id") ON DELETE CASCADE;
