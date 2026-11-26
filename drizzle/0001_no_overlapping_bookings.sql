-- Un host non può avere due slot confermati sovrapposti.
-- Gli slot dei webinar sono UN solo booking con più attendees, quindi non confliggono.
CREATE EXTENSION IF NOT EXISTS btree_gist;
--> statement-breakpoint
ALTER TABLE "bookings"
  ADD CONSTRAINT "bookings_no_overlap"
  EXCLUDE USING gist (
    "host_id" WITH =,
    tstzrange("starts_at", "ends_at") WITH &&
  ) WHERE ("status" = 'confirmed');
--> statement-breakpoint
ALTER TABLE "bookings"
  ADD CONSTRAINT "bookings_ends_after_starts" CHECK ("ends_at" > "starts_at");
