CREATE TABLE "email_sends" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"influencer_id" uuid NOT NULL,
	"message_id" uuid,
	"campaign_id" uuid,
	"to_email" text NOT NULL,
	"status" text NOT NULL,
	"automatic" boolean DEFAULT false NOT NULL,
	"detail" text,
	"provider_message_id" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "email_suppressions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agency_settings" ADD COLUMN "email_auto_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "agency_settings" ADD COLUMN "email_hourly_limit" integer;--> statement-breakpoint
ALTER TABLE "agency_settings" ADD COLUMN "email_daily_limit" integer;--> statement-breakpoint
ALTER TABLE "agency_settings" ADD COLUMN "email_window_start" smallint DEFAULT 9 NOT NULL;--> statement-breakpoint
ALTER TABLE "agency_settings" ADD COLUMN "email_window_end" smallint DEFAULT 19 NOT NULL;--> statement-breakpoint
ALTER TABLE "agency_settings" ADD COLUMN "email_subject" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "auto_email" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "auto_email_style" "message_style";--> statement-breakpoint
ALTER TABLE "email_sends" ADD CONSTRAINT "email_sends_influencer_id_influencers_id_fk" FOREIGN KEY ("influencer_id") REFERENCES "public"."influencers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_sends" ADD CONSTRAINT "email_sends_message_id_outreach_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."outreach_messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_sends" ADD CONSTRAINT "email_sends_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_sends" ADD CONSTRAINT "email_sends_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "email_sends_one_per_influencer_uq" ON "email_sends" USING btree ("influencer_id") WHERE "email_sends"."status" IN ('sending','sent');--> statement-breakpoint
CREATE INDEX "email_sends_status_time_idx" ON "email_sends" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "email_suppressions_email_uq" ON "email_suppressions" USING btree ("email");--> statement-breakpoint
ALTER TABLE "email_sends" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "email_suppressions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_email_sends_updated_at ON public.email_sends;--> statement-breakpoint
CREATE TRIGGER trg_email_sends_updated_at BEFORE UPDATE ON public.email_sends FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
