CREATE TABLE "consents" (
	"id" serial PRIMARY KEY NOT NULL,
	"customer_id" integer NOT NULL,
	"channel" text NOT NULL,
	"purpose" text NOT NULL,
	"granted" boolean NOT NULL,
	"changed_by" text NOT NULL,
	"reason" text NOT NULL,
	"updated_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "handoffs" (
	"id" serial PRIMARY KEY NOT NULL,
	"customer_id" integer NOT NULL,
	"lead_id" integer,
	"deal_id" integer,
	"priority_tier" text NOT NULL,
	"sla_hours" double precision NOT NULL,
	"sla_due_at" timestamp NOT NULL,
	"context_pack" jsonb NOT NULL,
	"rep_id" integer,
	"match_scores" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"confirmed_at" timestamp,
	"created_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "health_scores" (
	"id" serial PRIMARY KEY NOT NULL,
	"customer_id" integer NOT NULL,
	"score" integer NOT NULL,
	"reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"stale" boolean DEFAULT false NOT NULL,
	"created_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "identities" (
	"id" serial PRIMARY KEY NOT NULL,
	"customer_id" integer NOT NULL,
	"kind" text NOT NULL,
	"value" text NOT NULL,
	"verified" boolean DEFAULT false NOT NULL,
	"source" text NOT NULL,
	"created_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "merge_log" (
	"id" serial PRIMARY KEY NOT NULL,
	"survivor_id" integer NOT NULL,
	"absorbed_id" integer NOT NULL,
	"rule" text NOT NULL,
	"before" jsonb NOT NULL,
	"after" jsonb NOT NULL,
	"moved" jsonb NOT NULL,
	"merged_by" text NOT NULL,
	"undone_at" timestamp,
	"undone_by" text,
	"created_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "merge_reviews" (
	"id" serial PRIMARY KEY NOT NULL,
	"survivor_id" integer NOT NULL,
	"candidate_id" integer NOT NULL,
	"match_type" text NOT NULL,
	"evidence" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"decided_by" text,
	"decided_at" timestamp,
	"created_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "partb_steps" (
	"id" serial PRIMARY KEY NOT NULL,
	"scenario" text NOT NULL,
	"step" integer NOT NULL,
	"at" timestamp NOT NULL,
	"title" text NOT NULL,
	"event" text NOT NULL,
	"analytics" text DEFAULT '' NOT NULL,
	"rule" text DEFAULT '' NOT NULL,
	"codes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"decision" text DEFAULT '' NOT NULL,
	"handoff" text DEFAULT '' NOT NULL,
	"crm_updates" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sent" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"blocked" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "priority_log" (
	"id" serial PRIMARY KEY NOT NULL,
	"customer_id" integer,
	"claims" jsonb NOT NULL,
	"winner" text NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "score_overrides" (
	"id" serial PRIMARY KEY NOT NULL,
	"customer_id" integer NOT NULL,
	"lead_id" integer,
	"field" text NOT NULL,
	"old_value" text,
	"new_value" text NOT NULL,
	"reason" text NOT NULL,
	"changed_by" text NOT NULL,
	"created_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "source_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"source" text NOT NULL,
	"identifier" text NOT NULL,
	"customer_id" integer,
	"type" text NOT NULL,
	"created_at" timestamp NOT NULL
);
--> statement-breakpoint
ALTER TABLE "communications" ADD COLUMN "purpose" text;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "hs_id" text;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "merged_into_id" integer;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "owner_team" text;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "owner_user" text;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "health" integer;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "health_reasons" jsonb;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "health_stale" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "health_updated_at" timestamp;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "value_tier" text;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "field_sources" jsonb;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "partb_key" text;--> statement-breakpoint
ALTER TABLE "deals" ADD COLUMN "hold_status" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "ref" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "merged_into_lead_id" integer;--> statement-breakpoint
ALTER TABLE "reps" ADD COLUMN "pool" text DEFAULT 'core' NOT NULL;--> statement-breakpoint
ALTER TABLE "reps" ADD COLUMN "open_deals_snapshot" integer;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "consents_customer_channel_purpose" ON "consents" ("customer_id","channel","purpose");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "customers_hs_id" ON "customers" ("hs_id") WHERE "hs_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "customers_partb_key" ON "customers" ("partb_key") WHERE "partb_key" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "identities_value" ON "identities" ("kind","value");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "communications_customer_created" ON "communications" ("customer_id","created_at");--> statement-breakpoint
-- Part B standardises CSAT on a 5-point scale: convert the existing 10-point values once.
UPDATE "customers" SET "last_csat" = GREATEST(1, ROUND("last_csat" / 2.0)) WHERE "last_csat" IS NOT NULL;--> statement-breakpoint
UPDATE "tickets" SET "csat" = GREATEST(1, ROUND("csat" / 2.0)) WHERE "csat" IS NOT NULL;
