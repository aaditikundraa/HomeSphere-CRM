CREATE TABLE "activities" (
	"id" serial PRIMARY KEY NOT NULL,
	"customer_id" integer NOT NULL,
	"team" text NOT NULL,
	"type" text NOT NULL,
	"title" text NOT NULL,
	"detail" text DEFAULT '' NOT NULL,
	"automation_key" text,
	"mode" text DEFAULT 'onesphere' NOT NULL,
	"created_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "appointments" (
	"id" serial PRIMARY KEY NOT NULL,
	"customer_id" integer NOT NULL,
	"deal_id" integer,
	"ticket_id" integer,
	"type" text NOT NULL,
	"technician" text NOT NULL,
	"scheduled_at" timestamp NOT NULL,
	"status" text DEFAULT 'scheduled' NOT NULL,
	"priority" boolean DEFAULT false NOT NULL,
	"created_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "approvals" (
	"id" serial PRIMARY KEY NOT NULL,
	"automation_key" text NOT NULL,
	"customer_id" integer,
	"team" text NOT NULL,
	"kind" text NOT NULL,
	"ref_id" integer,
	"title" text NOT NULL,
	"detail" text NOT NULL,
	"recommendation" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"decided_by" text,
	"decision_note" text,
	"created_at" timestamp NOT NULL,
	"decided_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "automation_runs" (
	"id" serial PRIMARY KEY NOT NULL,
	"automation_key" text NOT NULL,
	"customer_id" integer,
	"trigger_event" text NOT NULL,
	"conditions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"actions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"human_step" text,
	"outcome" text NOT NULL,
	"mode" text DEFAULT 'onesphere' NOT NULL,
	"created_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "automations" (
	"key" text PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "campaigns" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"product" text NOT NULL,
	"target_segments" jsonb NOT NULL,
	"message" text NOT NULL,
	"mode" text NOT NULL,
	"sent_count" integer DEFAULT 0 NOT NULL,
	"suppressed_count" integer DEFAULT 0 NOT NULL,
	"personalised_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chat_messages" (
	"id" serial PRIMARY KEY NOT NULL,
	"session_id" text NOT NULL,
	"customer_id" integer NOT NULL,
	"role" text NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "communications" (
	"id" serial PRIMARY KEY NOT NULL,
	"customer_id" integer NOT NULL,
	"channel" text NOT NULL,
	"direction" text DEFAULT 'outbound' NOT NULL,
	"subject" text DEFAULT '' NOT NULL,
	"body" text NOT NULL,
	"status" text DEFAULT 'logged' NOT NULL,
	"status_note" text,
	"automation_key" text,
	"sent_by" text DEFAULT 'Automation' NOT NULL,
	"mode" text DEFAULT 'onesphere' NOT NULL,
	"created_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "customers" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"phone" text NOT NULL,
	"city" text NOT NULL,
	"segment" text NOT NULL,
	"property_type" text NOT NULL,
	"home_owner" boolean DEFAULT true NOT NULL,
	"business_name" text,
	"locations" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'prospect' NOT NULL,
	"lifetime_value" integer DEFAULT 0 NOT NULL,
	"products" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"referrals_count" integer DEFAULT 0 NOT NULL,
	"referred_by_id" integer,
	"care_status" text DEFAULT 'none' NOT NULL,
	"care_renewal_date" timestamp,
	"warranty_end_date" timestamp,
	"last_csat" integer,
	"app_usage_change" integer DEFAULT 0 NOT NULL,
	"device_usage_change" integer DEFAULT 0 NOT NULL,
	"offer_non_responses" integer DEFAULT 0 NOT NULL,
	"churn_score" integer DEFAULT 0 NOT NULL,
	"churn_reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"service_hold" boolean DEFAULT false NOT NULL,
	"service_hold_reason" text,
	"consent_marketing" boolean DEFAULT true NOT NULL,
	"account_owner_id" integer,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "deals" (
	"id" serial PRIMARY KEY NOT NULL,
	"customer_id" integer NOT NULL,
	"lead_id" integer,
	"rep_id" integer,
	"title" text NOT NULL,
	"value" integer NOT NULL,
	"stage" text DEFAULT 'contact' NOT NULL,
	"probability" integer DEFAULT 10 NOT NULL,
	"expected_close" timestamp,
	"stage_entered_at" timestamp NOT NULL,
	"last_contact_at" timestamp,
	"quote_sent_at" timestamp,
	"quote_expires_at" timestamp,
	"discount_pct" integer DEFAULT 0 NOT NULL,
	"discount_status" text,
	"lost_reason" text,
	"decision_makers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"consultant_id" integer,
	"site_visit_at" timestamp,
	"recommended_bundle" text,
	"proposal_draft" text,
	"next_best_action" text,
	"nba_reason" text,
	"nba_status" text,
	"stalled" boolean DEFAULT false NOT NULL,
	"pinned" boolean DEFAULT false NOT NULL,
	"created_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "devices" (
	"id" serial PRIMARY KEY NOT NULL,
	"customer_id" integer NOT NULL,
	"type" text NOT NULL,
	"location" text NOT NULL,
	"status" text DEFAULT 'online' NOT NULL,
	"last_seen_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "leads" (
	"id" serial PRIMARY KEY NOT NULL,
	"customer_id" integer NOT NULL,
	"source" text NOT NULL,
	"product_interest" text NOT NULL,
	"enquiry" text DEFAULT '' NOT NULL,
	"budget" integer,
	"fit_score" integer DEFAULT 0 NOT NULL,
	"intent_score" integer DEFAULT 0 NOT NULL,
	"score" integer DEFAULT 0 NOT NULL,
	"stage" text DEFAULT 'new' NOT NULL,
	"nurture_track" text,
	"partner_name" text,
	"reject_reason" text,
	"assigned_rep_id" integer,
	"handoff_priority" text,
	"handoff_summary" text,
	"is_existing_customer" boolean DEFAULT false NOT NULL,
	"created_at" timestamp NOT NULL,
	"last_activity_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" serial PRIMARY KEY NOT NULL,
	"team" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"severity" text DEFAULT 'info' NOT NULL,
	"link" text,
	"read" boolean DEFAULT false NOT NULL,
	"created_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "once_flags" (
	"key" text PRIMARY KEY NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reps" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"role" text NOT NULL,
	"city" text NOT NULL,
	"expertise" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"conversion_rate" double precision DEFAULT 0.2 NOT NULL,
	"capacity" integer DEFAULT 60 NOT NULL,
	"max_deal_value" integer DEFAULT 100000 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tickets" (
	"id" serial PRIMARY KEY NOT NULL,
	"customer_id" integer NOT NULL,
	"channel" text NOT NULL,
	"source" text DEFAULT 'customer' NOT NULL,
	"category" text NOT NULL,
	"subject" text NOT NULL,
	"description" text NOT NULL,
	"priority" text DEFAULT 'P3' NOT NULL,
	"priority_score" integer DEFAULT 0 NOT NULL,
	"priority_reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"priority_overridden" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"sentiment" text DEFAULT 'neutral' NOT NULL,
	"is_complaint" boolean DEFAULT false NOT NULL,
	"queue" text DEFAULT 'General support' NOT NULL,
	"sla_due_at" timestamp,
	"created_at" timestamp NOT NULL,
	"resolved_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"password_hash" text NOT NULL,
	"team" text NOT NULL,
	"rep_id" integer,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "web_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"customer_id" integer NOT NULL,
	"type" text NOT NULL,
	"detail" text NOT NULL,
	"created_at" timestamp NOT NULL
);
