ALTER TABLE "sky_bookmarks" RENAME TO "atlas_bookmarks";--> statement-breakpoint
ALTER TABLE "sky_comparisons" RENAME TO "atlas_comparisons";--> statement-breakpoint
ALTER TABLE "sky_mosaics" RENAME TO "atlas_mosaics";--> statement-breakpoint
ALTER TABLE "sky" RENAME TO "atlas_observations";--> statement-breakpoint
ALTER TABLE "atlas_comparisons" RENAME CONSTRAINT "sky_comparison_pair_check" TO "atlas_comparison_pair_check";--> statement-breakpoint
ALTER TABLE "atlas_mosaics" RENAME CONSTRAINT "sky_mosaic_week_check" TO "atlas_mosaic_week_check";--> statement-breakpoint
ALTER TABLE "atlas_observations" RENAME CONSTRAINT "sky_status_check" TO "atlas_observations_status_check";--> statement-breakpoint
ALTER TABLE "atlas_observations" RENAME CONSTRAINT "sky_assets_check" TO "atlas_observations_assets_check";--> statement-breakpoint
ALTER INDEX "sky_comparison_catalog_idx" RENAME TO "atlas_comparison_catalog_idx";--> statement-breakpoint
ALTER INDEX "sky_mosaic_week_idx" RENAME TO "atlas_mosaic_week_idx";--> statement-breakpoint
ALTER INDEX "sky_catalog_idx" RENAME TO "atlas_observations_catalog_idx";--> statement-breakpoint
ALTER INDEX "sky_product_idx" RENAME TO "atlas_observations_product_idx";