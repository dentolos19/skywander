ALTER TABLE "atlas_candidate_runs" DROP CONSTRAINT "atlas_candidate_runs_generation_id_key";--> statement-breakpoint
ALTER TABLE "atlas_candidate_runs" ADD COLUMN "product_id" uuid;--> statement-breakpoint
ALTER TABLE "atlas_region_generations" ADD COLUMN "inventory" jsonb;--> statement-breakpoint
ALTER TABLE "atlas_candidate_runs" ADD CONSTRAINT "atlas_candidate_runs_product_id_key" UNIQUE("product_id");--> statement-breakpoint
CREATE UNIQUE INDEX "atlas_candidate_runs_legacy_generation_idx" ON "atlas_candidate_runs" ("generation_id") WHERE "product_id" is null;--> statement-breakpoint
CREATE INDEX "atlas_product_requests_candidate_idx" ON "atlas_product_requests" (("parameters"->>'request_id'),("parameters"->>'generation_id'),"created_at") WHERE "kind"='candidates';--> statement-breakpoint
ALTER TABLE "atlas_candidate_runs" ADD CONSTRAINT "atlas_candidate_runs_product_id_atlas_product_requests_id_fkey" FOREIGN KEY ("product_id") REFERENCES "atlas_product_requests"("id");--> statement-breakpoint
ALTER TABLE "atlas_product_requests" DROP CONSTRAINT "atlas_product_requests_kind_check", ADD CONSTRAINT "atlas_product_requests_kind_check" CHECK ("kind" in ('cube', 'rgb', 'difference', 'candidates'));--> statement-breakpoint
UPDATE atlas_region_generations g SET inventory=q.inventory
FROM atlas_region_requests q
WHERE g.request_id=q.id AND q.inventory->>'fingerprint'=g.inventory_fingerprint;
