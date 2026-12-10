-- Remove copies left by double-clicks before the unique index (keeps the first row of each step).
DELETE FROM "partb_steps" a USING "partb_steps" b WHERE a."scenario" = b."scenario" AND a."step" = b."step" AND a."id" > b."id";--> statement-breakpoint
CREATE UNIQUE INDEX "partb_steps_scenario_step_uq" ON "partb_steps" USING btree ("scenario","step");