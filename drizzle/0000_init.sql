CREATE TYPE "public"."attribute_source" AS ENUM('manual', 'ai_inferred', 'provider');--> statement-breakpoint
CREATE TYPE "public"."campaign_status" AS ENUM('active', 'paused', 'archived');--> statement-breakpoint
CREATE TYPE "public"."contact_channel" AS ENUM('instagram_dm', 'email', 'whatsapp', 'phone', 'other');--> statement-breakpoint
CREATE TYPE "public"."contact_event_type" AS ENUM('message_sent', 'follow_up_sent', 'reply_received', 'marked_interested', 'marked_not_interested', 'partnership_closed', 'other');--> statement-breakpoint
CREATE TYPE "public"."data_source" AS ENUM('meta_hashtag', 'meta_business_discovery', 'manual', 'csv_import', 'licensed_provider', 'demo');--> statement-breakpoint
CREATE TYPE "public"."gender" AS ENUM('female', 'male', 'other', 'unknown');--> statement-breakpoint
CREATE TYPE "public"."ig_account_type" AS ENUM('business', 'creator', 'personal', 'unknown');--> statement-breakpoint
CREATE TYPE "public"."influencer_status" AS ENUM('new_profile', 'pending_analysis', 'approved', 'message_generated', 'contacted', 'replied', 'interested', 'not_interested', 'partnership_closed');--> statement-breakpoint
CREATE TYPE "public"."integration_provider" AS ENUM('meta_graph', 'anthropic', 'modash', 'hypeauditor', 'phyllo', 'other_provider');--> statement-breakpoint
CREATE TYPE "public"."integration_status" AS ENUM('not_configured', 'pending_approval', 'connected', 'error', 'disabled');--> statement-breakpoint
CREATE TYPE "public"."message_language" AS ENUM('pt', 'es', 'en');--> statement-breakpoint
CREATE TYPE "public"."message_status" AS ENUM('draft', 'approved', 'sent', 'discarded');--> statement-breakpoint
CREATE TYPE "public"."message_style" AS ENUM('professional', 'casual', 'strategic');--> statement-breakpoint
CREATE TYPE "public"."niche" AS ENUM('lifestyle', 'fashion', 'beauty', 'entertainment', 'general_creator', 'fitness', 'food', 'travel', 'parenting', 'tech', 'gaming', 'music', 'other');--> statement-breakpoint
CREATE TYPE "public"."potential_category" AS ENUM('high', 'medium', 'low');--> statement-breakpoint
CREATE TYPE "public"."search_session_status" AS ENUM('draft', 'queued', 'running', 'paused', 'completed', 'failed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."session_hashtag_status" AS ENUM('pending', 'running', 'done', 'waiting_quota', 'failed');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('admin', 'member');--> statement-breakpoint
CREATE TABLE "agency_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"agency_name" text DEFAULT '' NOT NULL,
	"services" text DEFAULT '' NOT NULL,
	"positioning" text DEFAULT '' NOT NULL,
	"value_proposition" text DEFAULT '' NOT NULL,
	"signature" text DEFAULT '' NOT NULL,
	"contact_email" text,
	"website" text,
	"default_language" "message_language" DEFAULT 'pt' NOT NULL,
	"target_niches" "niche"[] DEFAULT ARRAY['lifestyle','fashion','beauty','entertainment','general_creator']::niche[] NOT NULL,
	"deprioritized_niches" "niche"[] DEFAULT ARRAY['fitness']::niche[] NOT NULL,
	"ideal_min_followers" integer DEFAULT 10000 NOT NULL,
	"ideal_max_followers" integer DEFAULT 500000 NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"actor_id" uuid,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"full_name" text,
	"role" "user_role" DEFAULT 'member' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "ai_analyses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"influencer_id" uuid NOT NULL,
	"score" smallint NOT NULL,
	"category" "potential_category" NOT NULL,
	"metrics_score" smallint,
	"ai_score" smallint,
	"niche_fit_score" smallint,
	"content_quality_score" smallint,
	"commercial_score" smallint,
	"brand_safety_score" smallint,
	"explanation" text NOT NULL,
	"strengths" text[] DEFAULT ARRAY[]::text[] NOT NULL,
	"concerns" text[] DEFAULT ARRAY[]::text[] NOT NULL,
	"content_highlights" text[] DEFAULT ARRAY[]::text[] NOT NULL,
	"detected_niches" "niche"[] DEFAULT ARRAY[]::niche[] NOT NULL,
	"detected_language" "message_language",
	"inferred_country" text,
	"inferred_city" text,
	"is_fitness_exclusive" boolean DEFAULT false NOT NULL,
	"insufficient_data" boolean DEFAULT false NOT NULL,
	"model" text NOT NULL,
	"prompt_version" text NOT NULL,
	"input_tokens" integer,
	"output_tokens" integer,
	"raw" jsonb,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_analyses_score_range" CHECK ("ai_analyses"."score" BETWEEN 0 AND 100)
);
--> statement-breakpoint
CREATE TABLE "contact_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"influencer_id" uuid NOT NULL,
	"campaign_id" uuid,
	"message_id" uuid,
	"type" "contact_event_type" NOT NULL,
	"channel" "contact_channel" DEFAULT 'instagram_dm' NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"notes" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "influencer_posts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"influencer_id" uuid NOT NULL,
	"ig_media_id" text NOT NULL,
	"permalink" text,
	"caption" text,
	"media_type" text,
	"media_url" text,
	"like_count" integer,
	"comments_count" integer,
	"posted_at" timestamp with time zone,
	"hashtags" text[] DEFAULT ARRAY[]::text[] NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "influencer_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"influencer_id" uuid NOT NULL,
	"captured_at" timestamp with time zone DEFAULT now() NOT NULL,
	"followers_count" integer,
	"media_count" integer,
	"avg_likes" numeric(12, 2),
	"avg_comments" numeric(12, 2),
	"engagement_rate" numeric(7, 3),
	"source" "data_source" NOT NULL
);
--> statement-breakpoint
CREATE TABLE "influencers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ig_user_id" text,
	"username" text NOT NULL,
	"username_stale" boolean DEFAULT false NOT NULL,
	"full_name" text,
	"biography" text,
	"profile_picture_url" text,
	"website" text,
	"public_email" text,
	"account_type" "ig_account_type" DEFAULT 'unknown' NOT NULL,
	"followers_count" integer,
	"follows_count" integer,
	"media_count" integer,
	"avg_likes" numeric(12, 2),
	"avg_comments" numeric(12, 2),
	"engagement_rate" numeric(7, 3),
	"posts_per_week" numeric(6, 2),
	"last_post_at" timestamp with time zone,
	"metrics_sample_size" smallint,
	"metrics_updated_at" timestamp with time zone,
	"primary_niche" "niche",
	"niches" "niche"[] DEFAULT ARRAY[]::niche[] NOT NULL,
	"country" text,
	"city" text,
	"location_source" "attribute_source",
	"gender" "gender" DEFAULT 'unknown' NOT NULL,
	"gender_source" "attribute_source",
	"language" "message_language",
	"language_source" "attribute_source",
	"status" "influencer_status" DEFAULT 'new_profile' NOT NULL,
	"potential_score" smallint,
	"potential_category" "potential_category",
	"priority_score" numeric(6, 2),
	"last_analysis_id" uuid,
	"last_analyzed_at" timestamp with time zone,
	"source" "data_source" NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"tags" text[] DEFAULT ARRAY[]::text[] NOT NULL,
	"created_by" uuid,
	"discovered_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "influencers_username_normalized" CHECK ("influencers"."username" = lower("influencers"."username")),
	CONSTRAINT "influencers_score_range" CHECK ("influencers"."potential_score" IS NULL OR "influencers"."potential_score" BETWEEN 0 AND 100)
);
--> statement-breakpoint
CREATE TABLE "notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"influencer_id" uuid NOT NULL,
	"body" text NOT NULL,
	"author_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "status_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"influencer_id" uuid NOT NULL,
	"from_status" "influencer_status",
	"to_status" "influencer_status" NOT NULL,
	"reason" text,
	"changed_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "campaign_influencers" (
	"campaign_id" uuid NOT NULL,
	"influencer_id" uuid NOT NULL,
	"added_by" uuid,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "campaign_influencers_campaign_id_influencer_id_pk" PRIMARY KEY("campaign_id","influencer_id")
);
--> statement-breakpoint
CREATE TABLE "campaigns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"status" "campaign_status" DEFAULT 'active' NOT NULL,
	"hashtags" text[] DEFAULT ARRAY[]::text[] NOT NULL,
	"target_niches" "niche"[] DEFAULT ARRAY[]::niche[] NOT NULL,
	"target_countries" text[] DEFAULT ARRAY[]::text[] NOT NULL,
	"target_cities" text[] DEFAULT ARRAY[]::text[] NOT NULL,
	"min_followers" integer,
	"max_followers" integer,
	"min_engagement_rate" numeric(7, 3),
	"min_score" smallint,
	"preferred_language" "message_language",
	"starts_on" date,
	"ends_on" date,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "outreach_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"influencer_id" uuid NOT NULL,
	"analysis_id" uuid,
	"campaign_id" uuid,
	"generation_batch_id" uuid NOT NULL,
	"style" "message_style" NOT NULL,
	"language" "message_language" NOT NULL,
	"original_text" text NOT NULL,
	"edited_text" text,
	"is_recommended" boolean DEFAULT false NOT NULL,
	"is_selected" boolean DEFAULT false NOT NULL,
	"status" "message_status" DEFAULT 'draft' NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"model" text NOT NULL,
	"prompt_version" text NOT NULL,
	"input_tokens" integer,
	"output_tokens" integer,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hashtag_quota_usage" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ig_account_id" text NOT NULL,
	"hashtag_id" uuid NOT NULL,
	"queried_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hashtags" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tag" text NOT NULL,
	"ig_hashtag_id" text,
	"total_searches" integer DEFAULT 0 NOT NULL,
	"last_searched_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hashtags_tag_normalized" CHECK ("hashtags"."tag" = lower("hashtags"."tag") AND "hashtags"."tag" !~ '^#')
);
--> statement-breakpoint
CREATE TABLE "integrations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" "integration_provider" NOT NULL,
	"status" "integration_status" DEFAULT 'not_configured' NOT NULL,
	"display_name" text,
	"external_account_id" text,
	"encrypted_credentials" text,
	"token_expires_at" timestamp with time zone,
	"scopes" text[] DEFAULT ARRAY[]::text[] NOT NULL,
	"last_checked_at" timestamp with time zone,
	"last_error" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "saved_searches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"hashtags" text[] DEFAULT ARRAY[]::text[] NOT NULL,
	"filters" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"campaign_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "search_session_hashtags" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"hashtag_id" uuid NOT NULL,
	"status" "session_hashtag_status" DEFAULT 'pending' NOT NULL,
	"cursor" text,
	"posts_scanned" integer DEFAULT 0 NOT NULL,
	"candidates_found" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"processed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "search_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"campaign_id" uuid,
	"status" "search_session_status" DEFAULT 'draft' NOT NULL,
	"filters" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"sources" "data_source"[] DEFAULT ARRAY['meta_hashtag']::data_source[] NOT NULL,
	"posts_scanned" integer DEFAULT 0 NOT NULL,
	"candidates_found" integer DEFAULT 0 NOT NULL,
	"new_profiles" integer DEFAULT 0 NOT NULL,
	"duplicates_skipped" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"started_at" timestamp with time zone,
	"paused_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "session_results" (
	"session_id" uuid NOT NULL,
	"influencer_id" uuid NOT NULL,
	"hashtag_id" uuid,
	"is_new" boolean NOT NULL,
	"found_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "session_results_session_id_influencer_id_pk" PRIMARY KEY("session_id","influencer_id")
);
--> statement-breakpoint
ALTER TABLE "agency_settings" ADD CONSTRAINT "agency_settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_analyses" ADD CONSTRAINT "ai_analyses_influencer_id_influencers_id_fk" FOREIGN KEY ("influencer_id") REFERENCES "public"."influencers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_analyses" ADD CONSTRAINT "ai_analyses_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact_events" ADD CONSTRAINT "contact_events_influencer_id_influencers_id_fk" FOREIGN KEY ("influencer_id") REFERENCES "public"."influencers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact_events" ADD CONSTRAINT "contact_events_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact_events" ADD CONSTRAINT "contact_events_message_id_outreach_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."outreach_messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact_events" ADD CONSTRAINT "contact_events_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "influencer_posts" ADD CONSTRAINT "influencer_posts_influencer_id_influencers_id_fk" FOREIGN KEY ("influencer_id") REFERENCES "public"."influencers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "influencer_snapshots" ADD CONSTRAINT "influencer_snapshots_influencer_id_influencers_id_fk" FOREIGN KEY ("influencer_id") REFERENCES "public"."influencers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "influencers" ADD CONSTRAINT "influencers_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notes" ADD CONSTRAINT "notes_influencer_id_influencers_id_fk" FOREIGN KEY ("influencer_id") REFERENCES "public"."influencers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notes" ADD CONSTRAINT "notes_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "status_history" ADD CONSTRAINT "status_history_influencer_id_influencers_id_fk" FOREIGN KEY ("influencer_id") REFERENCES "public"."influencers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "status_history" ADD CONSTRAINT "status_history_changed_by_users_id_fk" FOREIGN KEY ("changed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_influencers" ADD CONSTRAINT "campaign_influencers_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_influencers" ADD CONSTRAINT "campaign_influencers_influencer_id_influencers_id_fk" FOREIGN KEY ("influencer_id") REFERENCES "public"."influencers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_influencers" ADD CONSTRAINT "campaign_influencers_added_by_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outreach_messages" ADD CONSTRAINT "outreach_messages_influencer_id_influencers_id_fk" FOREIGN KEY ("influencer_id") REFERENCES "public"."influencers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outreach_messages" ADD CONSTRAINT "outreach_messages_analysis_id_ai_analyses_id_fk" FOREIGN KEY ("analysis_id") REFERENCES "public"."ai_analyses"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outreach_messages" ADD CONSTRAINT "outreach_messages_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outreach_messages" ADD CONSTRAINT "outreach_messages_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outreach_messages" ADD CONSTRAINT "outreach_messages_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hashtag_quota_usage" ADD CONSTRAINT "hashtag_quota_usage_hashtag_id_hashtags_id_fk" FOREIGN KEY ("hashtag_id") REFERENCES "public"."hashtags"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integrations" ADD CONSTRAINT "integrations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_searches" ADD CONSTRAINT "saved_searches_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_searches" ADD CONSTRAINT "saved_searches_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "search_session_hashtags" ADD CONSTRAINT "search_session_hashtags_session_id_search_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."search_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "search_session_hashtags" ADD CONSTRAINT "search_session_hashtags_hashtag_id_hashtags_id_fk" FOREIGN KEY ("hashtag_id") REFERENCES "public"."hashtags"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "search_sessions" ADD CONSTRAINT "search_sessions_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "search_sessions" ADD CONSTRAINT "search_sessions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_results" ADD CONSTRAINT "session_results_session_id_search_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."search_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_results" ADD CONSTRAINT "session_results_influencer_id_influencers_id_fk" FOREIGN KEY ("influencer_id") REFERENCES "public"."influencers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_results" ADD CONSTRAINT "session_results_hashtag_id_hashtags_id_fk" FOREIGN KEY ("hashtag_id") REFERENCES "public"."hashtags"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_log_entity_idx" ON "audit_log" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "audit_log_created_idx" ON "audit_log" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "ai_analyses_inf_idx" ON "ai_analyses" USING btree ("influencer_id","created_at");--> statement-breakpoint
CREATE INDEX "contact_events_inf_idx" ON "contact_events" USING btree ("influencer_id","occurred_at");--> statement-breakpoint
CREATE INDEX "contact_events_campaign_idx" ON "contact_events" USING btree ("campaign_id");--> statement-breakpoint
CREATE INDEX "contact_events_message_idx" ON "contact_events" USING btree ("message_id");--> statement-breakpoint
CREATE UNIQUE INDEX "influencer_posts_media_uq" ON "influencer_posts" USING btree ("ig_media_id");--> statement-breakpoint
CREATE INDEX "influencer_posts_inf_idx" ON "influencer_posts" USING btree ("influencer_id","posted_at");--> statement-breakpoint
CREATE INDEX "influencer_snapshots_inf_idx" ON "influencer_snapshots" USING btree ("influencer_id","captured_at");--> statement-breakpoint
CREATE UNIQUE INDEX "influencers_ig_user_id_uq" ON "influencers" USING btree ("ig_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "influencers_username_uq" ON "influencers" USING btree ("username");--> statement-breakpoint
CREATE INDEX "influencers_status_idx" ON "influencers" USING btree ("status");--> statement-breakpoint
CREATE INDEX "influencers_niche_idx" ON "influencers" USING btree ("primary_niche");--> statement-breakpoint
CREATE INDEX "influencers_niches_gin" ON "influencers" USING gin ("niches");--> statement-breakpoint
CREATE INDEX "influencers_country_city_idx" ON "influencers" USING btree ("country","city");--> statement-breakpoint
CREATE INDEX "influencers_followers_idx" ON "influencers" USING btree ("followers_count");--> statement-breakpoint
CREATE INDEX "influencers_engagement_idx" ON "influencers" USING btree ("engagement_rate");--> statement-breakpoint
CREATE INDEX "influencers_score_idx" ON "influencers" USING btree ("potential_score");--> statement-breakpoint
CREATE INDEX "influencers_priority_idx" ON "influencers" USING btree ("priority_score");--> statement-breakpoint
CREATE INDEX "notes_inf_idx" ON "notes" USING btree ("influencer_id","created_at");--> statement-breakpoint
CREATE INDEX "status_history_inf_idx" ON "status_history" USING btree ("influencer_id","created_at");--> statement-breakpoint
CREATE INDEX "campaign_influencers_inf_idx" ON "campaign_influencers" USING btree ("influencer_id");--> statement-breakpoint
CREATE INDEX "campaigns_status_idx" ON "campaigns" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "outreach_batch_style_uq" ON "outreach_messages" USING btree ("generation_batch_id","style");--> statement-breakpoint
CREATE UNIQUE INDEX "outreach_batch_selected_uq" ON "outreach_messages" USING btree ("generation_batch_id") WHERE "outreach_messages"."is_selected";--> statement-breakpoint
CREATE INDEX "outreach_inf_idx" ON "outreach_messages" USING btree ("influencer_id","created_at");--> statement-breakpoint
CREATE INDEX "outreach_style_status_idx" ON "outreach_messages" USING btree ("style","status");--> statement-breakpoint
CREATE INDEX "outreach_campaign_idx" ON "outreach_messages" USING btree ("campaign_id");--> statement-breakpoint
CREATE INDEX "hashtag_quota_account_time_idx" ON "hashtag_quota_usage" USING btree ("ig_account_id","queried_at");--> statement-breakpoint
CREATE UNIQUE INDEX "hashtags_tag_uq" ON "hashtags" USING btree ("tag");--> statement-breakpoint
CREATE UNIQUE INDEX "integrations_provider_account_uq" ON "integrations" USING btree ("provider","external_account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "search_session_hashtags_uq" ON "search_session_hashtags" USING btree ("session_id","hashtag_id");--> statement-breakpoint
CREATE INDEX "search_sessions_status_idx" ON "search_sessions" USING btree ("status");--> statement-breakpoint
CREATE INDEX "search_sessions_created_idx" ON "search_sessions" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "session_results_inf_idx" ON "session_results" USING btree ("influencer_id");