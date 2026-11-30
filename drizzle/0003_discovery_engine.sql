CREATE TABLE "session_candidates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"username" text NOT NULL,
	"hashtag_id" uuid,
	"mentions" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"reason" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"influencer_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "search_session_hashtags" ADD COLUMN "phase" text DEFAULT 'top' NOT NULL;--> statement-breakpoint
ALTER TABLE "search_session_hashtags" ADD COLUMN "available_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "search_sessions" ADD COLUMN "max_posts_per_hashtag" integer DEFAULT 100 NOT NULL;--> statement-breakpoint
ALTER TABLE "search_sessions" ADD COLUMN "stats" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "search_sessions" ADD COLUMN "next_run_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "search_sessions" ADD COLUMN "lease_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "search_sessions" ADD COLUMN "waiting_reason" text;--> statement-breakpoint
ALTER TABLE "session_candidates" ADD CONSTRAINT "session_candidates_session_id_search_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."search_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_candidates" ADD CONSTRAINT "session_candidates_hashtag_id_hashtags_id_fk" FOREIGN KEY ("hashtag_id") REFERENCES "public"."hashtags"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_candidates" ADD CONSTRAINT "session_candidates_influencer_id_influencers_id_fk" FOREIGN KEY ("influencer_id") REFERENCES "public"."influencers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "session_candidates_uq" ON "session_candidates" USING btree ("session_id","username");--> statement-breakpoint
CREATE INDEX "session_candidates_status_idx" ON "session_candidates" USING btree ("session_id","status");