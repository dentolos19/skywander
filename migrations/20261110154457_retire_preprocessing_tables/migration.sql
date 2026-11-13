ALTER TABLE "atlas_comparisons" DROP CONSTRAINT "sky_comparisons_mosaic_a_sky_mosaics_id_fkey";--> statement-breakpoint
ALTER TABLE "atlas_comparisons" DROP CONSTRAINT "sky_comparisons_mosaic_b_sky_mosaics_id_fkey";--> statement-breakpoint
DROP TABLE "atlas_bookmarks";--> statement-breakpoint
DROP TABLE "atlas_comparisons";--> statement-breakpoint
DROP TABLE "atlas_discovery_windows";--> statement-breakpoint
DROP TABLE "atlas_frame_retries";--> statement-breakpoint
DROP TABLE "atlas_mosaics";--> statement-breakpoint
DROP TABLE "atlas_observations";--> statement-breakpoint
DROP TABLE "atlas_refreshes";