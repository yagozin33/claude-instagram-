CREATE TABLE "activity_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"influencer_id" uuid NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"source" "data_source" NOT NULL,
	"last_post_at" timestamp with time zone,
	"posts_per_week" numeric(6, 2),
	"posts_with_date" integer DEFAULT 0 NOT NULL,
	"window_days" integer NOT NULL,
	"classification" text NOT NULL,
	"story_status" text DEFAULT 'unavailable_api' NOT NULL,
	"created_by" uuid
);
--> statement-breakpoint
CREATE TABLE "story_observations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"influencer_id" uuid NOT NULL,
	"observed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"has_story" boolean NOT NULL,
	"description" text,
	"created_by" uuid
);
--> statement-breakpoint
ALTER TABLE "agency_settings" ADD COLUMN "ai_monthly_budget_usd" numeric(10, 2);--> statement-breakpoint
ALTER TABLE "agency_settings" ADD COLUMN "activity_window_days" integer DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE "influencers" ADD COLUMN "activity_status" text;--> statement-breakpoint
ALTER TABLE "influencers" ADD COLUMN "activity_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "influencers" ADD COLUMN "activity_refresh_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "influencers" ADD COLUMN "activity_error" text;--> statement-breakpoint
ALTER TABLE "influencers" ADD COLUMN "story_status" text;--> statement-breakpoint
ALTER TABLE "influencers" ADD COLUMN "story_observed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "activity_checks" ADD CONSTRAINT "activity_checks_influencer_id_influencers_id_fk" FOREIGN KEY ("influencer_id") REFERENCES "public"."influencers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_checks" ADD CONSTRAINT "activity_checks_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "story_observations" ADD CONSTRAINT "story_observations_influencer_id_influencers_id_fk" FOREIGN KEY ("influencer_id") REFERENCES "public"."influencers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "story_observations" ADD CONSTRAINT "story_observations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "activity_checks_inf_idx" ON "activity_checks" USING btree ("influencer_id","checked_at");--> statement-breakpoint
CREATE INDEX "story_observations_inf_idx" ON "story_observations" USING btree ("influencer_id","observed_at");--> statement-breakpoint
CREATE INDEX "influencers_activity_queue_idx" ON "influencers" USING btree ("activity_refresh_requested_at");--> statement-breakpoint
CREATE INDEX "influencers_activity_status_idx" ON "influencers" USING btree ("activity_status");