CREATE TABLE "atlas_refreshes" (
	"id" text PRIMARY KEY,
	"cutoff" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone
);
