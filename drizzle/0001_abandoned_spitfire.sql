CREATE TABLE "service_agents" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"skills" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"city" text NOT NULL,
	"capacity" integer DEFAULT 8 NOT NULL,
	"level" text DEFAULT 'agent' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stakeholders" (
	"id" serial PRIMARY KEY NOT NULL,
	"deal_id" integer NOT NULL,
	"name" text NOT NULL,
	"role" text DEFAULT 'other' NOT NULL,
	"influence" text DEFAULT 'influencer' NOT NULL,
	"contacted" boolean DEFAULT false NOT NULL,
	"created_at" timestamp NOT NULL
);
--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "note" text;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "handover" jsonb;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "rescheduled_from_id" integer;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "mode" text;--> statement-breakpoint
ALTER TABLE "communications" ADD COLUMN "kind" text;--> statement-breakpoint
ALTER TABLE "communications" ADD COLUMN "replied_at" timestamp;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "entitlement" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "entitlement_ends_at" timestamp;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "app_activated_at" timestamp;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "onboarding_started_at" timestamp;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "last_preventive_visit_at" timestamp;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "last_nps" integer;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "last_review_ask_at" timestamp;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "flats" integer;--> statement-breakpoint
ALTER TABLE "deals" ADD COLUMN "bundle_why" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "deals" ADD COLUMN "first_contact_due_at" timestamp;--> statement-breakpoint
ALTER TABLE "deals" ADD COLUMN "first_contact_at" timestamp;--> statement-breakpoint
ALTER TABLE "deals" ADD COLUMN "site_notes" text;--> statement-breakpoint
ALTER TABLE "deals" ADD COLUMN "special_instructions" text;--> statement-breakpoint
ALTER TABLE "deals" ADD COLUMN "society_flats" integer;--> statement-breakpoint
ALTER TABLE "deals" ADD COLUMN "per_flat_price" integer;--> statement-breakpoint
ALTER TABLE "deals" ADD COLUMN "amc_included" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "deals" ADD COLUMN "mode" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "mode" text;--> statement-breakpoint
ALTER TABLE "reps" ADD COLUMN "industries" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "sla_hours" double precision;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "assigned_agent_id" integer;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "agent_reason" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "escalation_level" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "first_response_at" timestamp;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "survey_sent_at" timestamp;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "csat" integer;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "nps" integer;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "mode" text;