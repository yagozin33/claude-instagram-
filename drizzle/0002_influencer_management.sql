CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
ALTER TABLE "influencers" ADD COLUMN "metrics_source" "data_source";--> statement-breakpoint
ALTER TABLE "influencers" ADD COLUMN "archive_reason" text;--> statement-breakpoint
CREATE INDEX "influencers_discovered_idx" ON "influencers" USING btree ("discovered_at");--> statement-breakpoint
CREATE INDEX "influencers_username_trgm" ON "influencers" USING gin ("username" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "influencers_full_name_trgm" ON "influencers" USING gin ("full_name" gin_trgm_ops);--> statement-breakpoint
UPDATE "influencers" SET "metrics_source" = "source" WHERE "metrics_updated_at" IS NOT NULL AND "metrics_source" IS NULL;
