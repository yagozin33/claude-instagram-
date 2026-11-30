ALTER TYPE "public"."influencer_status" ADD VALUE IF NOT EXISTS 'analyzed';--> statement-breakpoint
ALTER TYPE "public"."influencer_status" ADD VALUE IF NOT EXISTS 'rejected';--> statement-breakpoint
ALTER TYPE "public"."influencer_status" ADD VALUE IF NOT EXISTS 'awaiting_send';--> statement-breakpoint
ALTER TYPE "public"."influencer_status" ADD VALUE IF NOT EXISTS 'follow_up_required';