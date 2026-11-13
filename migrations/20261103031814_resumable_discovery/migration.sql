CREATE TABLE "atlas_discovery_windows" (
	"id" text PRIMARY KEY,
	"rows" jsonb NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
