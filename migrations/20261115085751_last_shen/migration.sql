CREATE TABLE "atlas_product_requests" (
	"id" uuid PRIMARY KEY,
	"request_hash" text NOT NULL UNIQUE,
	"kind" text NOT NULL,
	"version" text NOT NULL,
	"parameters" jsonb NOT NULL,
	"state" text DEFAULT 'queued' NOT NULL,
	"counts" jsonb DEFAULT '{}' NOT NULL,
	"inventory" jsonb,
	"result" jsonb,
	"object_prefix" text,
	"assets" jsonb DEFAULT '[]' NOT NULL,
	"lease_token" uuid,
	"lease_expires_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error" text,
	"attempt_history" jsonb DEFAULT '[]' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "atlas_product_requests_kind_check" CHECK ("kind" in ('cube', 'rgb', 'difference')),
	CONSTRAINT "atlas_product_requests_state_check" CHECK ("state" in ('queued', 'discovering', 'reading', 'processing', 'publishing', 'ready', 'empty', 'failed', 'limited', 'canceled')),
	CONSTRAINT "atlas_product_requests_ready_check" CHECK ("state" <> 'ready' or ("result" is not null and "object_prefix" is not null))
);
--> statement-breakpoint
CREATE INDEX "atlas_product_requests_queue_idx" ON "atlas_product_requests" ("state","created_at");