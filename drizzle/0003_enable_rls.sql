-- Supabase espone le tabelle di "public" via API pubblica (chiave anon).
-- RLS attiva e nessuna policy: l'accesso con la chiave anon è chiuso del tutto.
-- L'app si collega con il ruolo "postgres" (BYPASSRLS), quindi non cambia nulla per lei.
ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "calendar_connections" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "availability_rules" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "availability_overrides" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "event_types" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "bookings" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "attendees" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "drizzle"."__drizzle_migrations" ENABLE ROW LEVEL SECURITY;
