ALTER TABLE "outreach_messages" ADD COLUMN "template_id" uuid;--> statement-breakpoint
ALTER TABLE "outreach_messages" ADD COLUMN "missing_markers" text[] DEFAULT ARRAY[]::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "outreach_messages" ADD COLUMN "personalization" jsonb;--> statement-breakpoint
ALTER TABLE "outreach_messages" ADD COLUMN "input_hash" text;--> statement-breakpoint
ALTER TABLE "outreach_messages" ADD CONSTRAINT "outreach_messages_template_id_message_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."message_templates"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "outreach_inf_hash_idx" ON "outreach_messages" USING btree ("influencer_id","input_hash");