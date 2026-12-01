CREATE TYPE "public"."campaign_decision" AS ENUM('pending', 'under_review', 'approved', 'rejected');--> statement-breakpoint
ALTER TYPE "public"."campaign_status" ADD VALUE IF NOT EXISTS 'draft';--> statement-breakpoint
ALTER TYPE "public"."campaign_status" ADD VALUE IF NOT EXISTS 'running';--> statement-breakpoint
ALTER TYPE "public"."campaign_status" ADD VALUE IF NOT EXISTS 'completed';--> statement-breakpoint
ALTER TYPE "public"."campaign_status" ADD VALUE IF NOT EXISTS 'exhausted';--> statement-breakpoint
ALTER TYPE "public"."campaign_status" ADD VALUE IF NOT EXISTS 'cancelled';--> statement-breakpoint
ALTER TABLE "campaign_influencers" ADD COLUMN "decision" "campaign_decision" DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "campaign_influencers" ADD COLUMN "decided_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "campaign_influencers" ADD COLUMN "decided_by" uuid;--> statement-breakpoint
ALTER TABLE "campaign_influencers" ADD COLUMN "decision_note" text;--> statement-breakpoint
ALTER TABLE "campaign_influencers" ADD COLUMN "qualified" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "campaign_influencers" ADD COLUMN "qualified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "campaign_influencers" ADD COLUMN "source_session_id" uuid;--> statement-breakpoint
ALTER TABLE "campaign_influencers" ADD COLUMN "source_hashtag_id" uuid;--> statement-breakpoint
ALTER TABLE "campaign_influencers" ADD COLUMN "next_action" text;--> statement-breakpoint
ALTER TABLE "campaign_influencers" ADD COLUMN "next_action_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "target_count" integer;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "filters" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "daily_contact_limit" integer;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "communication_guidelines" text;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "recent_rescan_hours" integer;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "status_reason" text;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "paused_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "finished_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "campaign_influencers" ADD CONSTRAINT "campaign_influencers_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "campaign_influencers_decision_idx" ON "campaign_influencers" USING btree ("campaign_id","decision");--> statement-breakpoint
ALTER TABLE "campaign_influencers" ADD CONSTRAINT "campaign_influencers_source_session_fk" FOREIGN KEY ("source_session_id") REFERENCES "public"."search_sessions"("id") ON DELETE set null;--> statement-breakpoint
ALTER TABLE "campaign_influencers" ADD CONSTRAINT "campaign_influencers_source_hashtag_fk" FOREIGN KEY ("source_hashtag_id") REFERENCES "public"."hashtags"("id") ON DELETE set null;
