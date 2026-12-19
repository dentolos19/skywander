CREATE TABLE `atlas_candidates` (
	`id` text PRIMARY KEY,
	`run_id` text NOT NULL,
	`candidate_key` text NOT NULL,
	`status` text NOT NULL,
	`priority` text NOT NULL,
	`ranker` text NOT NULL,
	`anomaly_score` real NOT NULL,
	`score_iforest` real NOT NULL,
	`score_lof` real NOT NULL,
	`score_robust` real NOT NULL,
	`rank_percentile` real NOT NULL,
	`motion_significance` real NOT NULL,
	`chi2_dof` real NOT NULL,
	`detection_count` integer NOT NULL,
	`reference_ra` real NOT NULL,
	`reference_dec` real NOT NULL,
	`reference_epoch` text NOT NULL,
	`vx_arcsec_hr` real NOT NULL,
	`vy_arcsec_hr` real NOT NULL,
	`speed_arcsec_hr` real NOT NULL,
	`evidence` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	CONSTRAINT `fk_atlas_candidates_run_id_atlas_candidate_runs_id_fk` FOREIGN KEY (`run_id`) REFERENCES `atlas_candidate_runs`(`id`) ON DELETE CASCADE,
	CONSTRAINT "atlas_candidates_status_check" CHECK("status" in ('insufficient_evidence', 'artifact_suspect', 'known_object_match', 'eligible_for_review')),
	CONSTRAINT "atlas_candidates_priority_check" CHECK("priority" in ('high', 'medium', 'low'))
);
--> statement-breakpoint
CREATE TABLE `atlas_candidate_runs` (
	`id` text PRIMARY KEY,
	`request_id` text NOT NULL,
	`generation_id` text NOT NULL,
	`product_id` text UNIQUE,
	`algorithm_version` text NOT NULL,
	`ranker` text NOT NULL,
	`frame_hash` text NOT NULL,
	`frame_count` integer NOT NULL,
	`status` text NOT NULL,
	`summary` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	CONSTRAINT `fk_atlas_candidate_runs_request_id_atlas_region_requests_id_fk` FOREIGN KEY (`request_id`) REFERENCES `atlas_region_requests`(`id`),
	CONSTRAINT `fk_atlas_candidate_runs_generation_id_atlas_region_generations_id_fk` FOREIGN KEY (`generation_id`) REFERENCES `atlas_region_generations`(`id`),
	CONSTRAINT `fk_atlas_candidate_runs_product_id_atlas_product_requests_id_fk` FOREIGN KEY (`product_id`) REFERENCES `atlas_product_requests`(`id`),
	CONSTRAINT "atlas_candidate_runs_status_check" CHECK("status" in ('complete', 'incomplete', 'skipped', 'failed'))
);
--> statement-breakpoint
CREATE TABLE `atlas_locks` (
	`key` text PRIMARY KEY,
	`token` text NOT NULL,
	`expires_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `atlas_product_requests` (
	`id` text PRIMARY KEY,
	`request_hash` text NOT NULL UNIQUE,
	`kind` text NOT NULL,
	`version` text NOT NULL,
	`parameters` text NOT NULL,
	`state` text DEFAULT 'queued' NOT NULL,
	`counts` text DEFAULT '{}' NOT NULL,
	`inventory` text,
	`result` text,
	`object_prefix` text,
	`assets` text DEFAULT '[]' NOT NULL,
	`lease_token` text,
	`lease_expires_at` text,
	`attempts` integer DEFAULT 0 NOT NULL,
	`error` text,
	`attempt_history` text DEFAULT '[]' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	CONSTRAINT "atlas_product_requests_kind_check" CHECK("kind" in ('cube', 'rgb', 'difference', 'candidates')),
	CONSTRAINT "atlas_product_requests_state_check" CHECK("state" in ('queued', 'discovering', 'reading', 'processing', 'publishing', 'ready', 'empty', 'failed', 'limited', 'canceled')),
	CONSTRAINT "atlas_product_requests_ready_check" CHECK("state" <> 'ready' or ("result" is not null and "object_prefix" is not null))
);
--> statement-breakpoint
CREATE TABLE `atlas_regions` (
	`id` text PRIMARY KEY,
	`geometry_hash` text NOT NULL UNIQUE,
	`geometry` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `atlas_region_generations` (
	`id` text PRIMARY KEY,
	`request_id` text NOT NULL,
	`snapshot_ids` text DEFAULT '[]' NOT NULL,
	`inventory_fingerprint` text NOT NULL,
	`inventory` text,
	`evidence` text DEFAULT '[]' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	CONSTRAINT `fk_atlas_region_generations_request_id_atlas_region_requests_id_fk` FOREIGN KEY (`request_id`) REFERENCES `atlas_region_requests`(`id`)
);
--> statement-breakpoint
CREATE TABLE `atlas_region_requests` (
	`id` text PRIMARY KEY,
	`region_id` text NOT NULL,
	`request_hash` text NOT NULL UNIQUE,
	`parameters` text NOT NULL,
	`state` text DEFAULT 'queued' NOT NULL,
	`counts` text DEFAULT '{}' NOT NULL,
	`inventory` text,
	`lease_token` text,
	`lease_expires_at` text,
	`attempts` integer DEFAULT 0 NOT NULL,
	`error` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`published_generation_id` text,
	`attempt_history` text DEFAULT '[]' NOT NULL,
	CONSTRAINT `fk_atlas_region_requests_region_id_atlas_regions_id_fk` FOREIGN KEY (`region_id`) REFERENCES `atlas_regions`(`id`),
	CONSTRAINT "atlas_region_requests_state_check" CHECK("state" in ('queued', 'discovering', 'reading', 'processing', 'publishing', 'ready', 'empty', 'failed', 'limited', 'canceled'))
);
--> statement-breakpoint
CREATE TABLE `atlas_snapshots` (
	`id` text PRIMARY KEY,
	`atlas_version` text NOT NULL,
	`freq` text NOT NULL,
	`cutoff_at` text NOT NULL,
	`object_prefix` text NOT NULL,
	`metadata` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `atlas_sources` (
	`id` text PRIMARY KEY,
	`atlas_version` text NOT NULL,
	`source_id` text NOT NULL,
	`processing_version` text NOT NULL,
	`observed_at` text NOT NULL,
	`metadata` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `spherex_observations` (
	`id` integer PRIMARY KEY,
	`scan` text NOT NULL,
	`key` text NOT NULL,
	`partition` text NOT NULL,
	`etag` text NOT NULL,
	`bytes` integer NOT NULL,
	`detector` integer NOT NULL,
	`observed_at` text NOT NULL,
	`em_min` real NOT NULL,
	`em_max` real NOT NULL,
	`x` real NOT NULL,
	`y` real NOT NULL,
	`z` real NOT NULL,
	`radius` real NOT NULL,
	`chord` real NOT NULL,
	`metadata` text NOT NULL,
	CONSTRAINT `fk_spherex_observations_partition_spherex_partitions_prefix_fk` FOREIGN KEY (`partition`) REFERENCES `spherex_partitions`(`prefix`),
	CONSTRAINT "spherex_observations_bounds" CHECK("radius" between 0 and 5 and "x" between -1 and 1 and "y" between -1 and 1 and "z" between -1 and 1 and "em_min">0 and "em_max">="em_min" and "detector" between 1 and 6)
);
--> statement-breakpoint
CREATE TABLE `spherex_partitions` (
	`prefix` text PRIMARY KEY,
	`release` text NOT NULL,
	`published_scan` text,
	`scanning` text,
	`cursor` text,
	`updated_at` text,
	`error` text,
	CONSTRAINT `fk_spherex_partitions_release_spherex_releases_release_fk` FOREIGN KEY (`release`) REFERENCES `spherex_releases`(`release`)
);
--> statement-breakpoint
CREATE TABLE `spherex_releases` (
	`release` text PRIMARY KEY,
	`listed_at` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `atlas_candidates_run_key_idx` ON `atlas_candidates` (`run_id`,`candidate_key`);--> statement-breakpoint
CREATE INDEX `atlas_candidates_run_priority_idx` ON `atlas_candidates` (`run_id`,`priority`);--> statement-breakpoint
CREATE UNIQUE INDEX `atlas_candidate_runs_legacy_generation_idx` ON `atlas_candidate_runs` (`generation_id`) WHERE "atlas_candidate_runs"."product_id" is null;--> statement-breakpoint
CREATE INDEX `atlas_candidate_runs_request_idx` ON `atlas_candidate_runs` (`request_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `atlas_product_requests_queue_idx` ON `atlas_product_requests` (`state`,`created_at`);--> statement-breakpoint
CREATE INDEX `atlas_product_requests_candidate_idx` ON `atlas_product_requests` (json_extract("parameters",'$.request_id'),json_extract("parameters",'$.generation_id'),`created_at`) WHERE "atlas_product_requests"."kind"='candidates';--> statement-breakpoint
CREATE INDEX `atlas_region_requests_queue_idx` ON `atlas_region_requests` (`state`,`created_at`);--> statement-breakpoint
CREATE INDEX `atlas_snapshot_catalog_idx` ON `atlas_snapshots` (`atlas_version`,`freq`,`cutoff_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `atlas_source_revision_idx` ON `atlas_sources` (`atlas_version`,`source_id`,`processing_version`);--> statement-breakpoint
CREATE UNIQUE INDEX `spherex_observations_scan_key_idx` ON `spherex_observations` (`scan`,`key`);--> statement-breakpoint
CREATE INDEX `spherex_observations_time_idx` ON `spherex_observations` (`observed_at`,`detector`);--> statement-breakpoint
CREATE INDEX `spherex_observations_partition_idx` ON `spherex_observations` (`partition`,`scan`);