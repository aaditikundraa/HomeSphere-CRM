-- Additive: indexes for the columns pages filter and sort on. IF NOT EXISTS keeps it safe to re-run.
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leads_customer_id_idx" ON "leads" USING btree ("customer_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "deals_customer_id_idx" ON "deals" USING btree ("customer_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tickets_customer_id_idx" ON "tickets" USING btree ("customer_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "communications_customer_id_idx" ON "communications" USING btree ("customer_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "activities_customer_id_idx" ON "activities" USING btree ("customer_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "web_events_customer_id_idx" ON "web_events" USING btree ("customer_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "devices_customer_id_idx" ON "devices" USING btree ("customer_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "appointments_customer_id_idx" ON "appointments" USING btree ("customer_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "automation_runs_customer_id_idx" ON "automation_runs" USING btree ("customer_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "chat_messages_customer_id_idx" ON "chat_messages" USING btree ("customer_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "health_scores_customer_id_idx" ON "health_scores" USING btree ("customer_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "handoffs_customer_id_idx" ON "handoffs" USING btree ("customer_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "approvals_customer_id_idx" ON "approvals" USING btree ("customer_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "stakeholders_deal_id_idx" ON "stakeholders" USING btree ("deal_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "appointments_ticket_id_idx" ON "appointments" USING btree ("ticket_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "appointments_deal_id_idx" ON "appointments" USING btree ("deal_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "customers_phone_idx" ON "customers" USING btree ("phone");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "customers_email_idx" ON "customers" USING btree ("email");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "customers_status_idx" ON "customers" USING btree ("status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "customers_created_at_idx" ON "customers" USING btree ("created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leads_stage_idx" ON "leads" USING btree ("stage");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leads_created_at_idx" ON "leads" USING btree ("created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "deals_stage_idx" ON "deals" USING btree ("stage");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "deals_created_at_idx" ON "deals" USING btree ("created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tickets_status_idx" ON "tickets" USING btree ("status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tickets_created_at_idx" ON "tickets" USING btree ("created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tickets_priority_idx" ON "tickets" USING btree ("priority");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "communications_status_idx" ON "communications" USING btree ("status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "communications_created_at_idx" ON "communications" USING btree ("created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "activities_created_at_idx" ON "activities" USING btree ("created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "automation_runs_created_at_idx" ON "automation_runs" USING btree ("created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "automation_runs_automation_key_idx" ON "automation_runs" USING btree ("automation_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "approvals_status_idx" ON "approvals" USING btree ("status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "notifications_created_at_idx" ON "notifications" USING btree ("created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "web_events_created_at_idx" ON "web_events" USING btree ("created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "approvals_status_team_idx" ON "approvals" USING btree ("status","team");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "communications_customer_created" ON "communications" USING btree ("customer_id","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "activities_customer_created_idx" ON "activities" USING btree ("customer_id","created_at");
