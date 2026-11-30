CREATE TABLE "ai_usage" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"purpose" text NOT NULL,
	"influencer_id" uuid,
	"analysis_id" uuid,
	"model" text NOT NULL,
	"status" text NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cache_read_tokens" integer DEFAULT 0 NOT NULL,
	"cache_write_tokens" integer DEFAULT 0 NOT NULL,
	"cost_usd" numeric(10, 6) DEFAULT 0 NOT NULL,
	"duration_ms" integer,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_analyses" ADD COLUMN "primary_niche" "niche";--> statement-breakpoint
ALTER TABLE "ai_analyses" ADD COLUMN "audience_assessment" text;--> statement-breakpoint
ALTER TABLE "ai_analyses" ADD COLUMN "commercial_assessment" text;--> statement-breakpoint
ALTER TABLE "ai_analyses" ADD COLUMN "metrics_breakdown" jsonb;--> statement-breakpoint
ALTER TABLE "ai_analyses" ADD COLUMN "input_hash" text;--> statement-breakpoint
ALTER TABLE "ai_analyses" ADD COLUMN "effort" text;--> statement-breakpoint
ALTER TABLE "ai_analyses" ADD COLUMN "cache_read_tokens" integer;--> statement-breakpoint
ALTER TABLE "ai_analyses" ADD COLUMN "cache_write_tokens" integer;--> statement-breakpoint
ALTER TABLE "ai_analyses" ADD COLUMN "cost_usd" numeric(10, 6);--> statement-breakpoint
ALTER TABLE "influencers" ADD COLUMN "analysis_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "influencers" ADD COLUMN "analysis_error" text;--> statement-breakpoint
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_influencer_id_influencers_id_fk" FOREIGN KEY ("influencer_id") REFERENCES "public"."influencers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_analysis_id_ai_analyses_id_fk" FOREIGN KEY ("analysis_id") REFERENCES "public"."ai_analyses"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_usage_created_idx" ON "ai_usage" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "ai_usage_influencer_idx" ON "ai_usage" USING btree ("influencer_id");--> statement-breakpoint
CREATE INDEX "influencers_analysis_queue_idx" ON "influencers" USING btree ("analysis_requested_at");