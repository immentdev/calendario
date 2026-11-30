ALTER TABLE "attendees" ADD COLUMN "timezone" text;--> statement-breakpoint
ALTER TABLE "attendees" ADD COLUMN "reminder_sent_at" timestamp with time zone;