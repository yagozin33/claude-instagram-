ALTER TABLE "campaign_influencers" ADD COLUMN "qualification" text DEFAULT 'pending_analysis' NOT NULL;--> statement-breakpoint
ALTER TABLE "campaign_influencers" ADD COLUMN "qualification_detail" jsonb;--> statement-breakpoint
ALTER TABLE "campaign_influencers" ADD COLUMN "evaluated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "next_run_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "lease_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "waiting_reason" text;--> statement-breakpoint
CREATE INDEX "campaign_influencers_qualification_idx" ON "campaign_influencers" USING btree ("campaign_id","qualification");--> statement-breakpoint
CREATE INDEX "campaigns_next_run_idx" ON "campaigns" USING btree ("next_run_at");--> statement-breakpoint
CREATE INDEX "search_sessions_campaign_idx" ON "search_sessions" USING btree ("campaign_id");