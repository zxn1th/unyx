DROP INDEX IF EXISTS "notifications_dedupe_key_idx";
--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_dedupe_key_idx" ON "notifications" USING btree ("user_id","dedupe_key") WHERE "notifications"."dedupe_key" <> '';
