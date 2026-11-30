import { timingSafeEqual } from "node:crypto";
import { sendDueReminders } from "@/lib/manage";

const safeEqual = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/**
 * Chiamata ogni 15 minuti da un job schedulato (GitHub Actions, gratis).
 * Protetta da CRON_SECRET: senza, chiunque potrebbe scatenare invii di email.
 * Ha anche l'effetto di tenere sveglio il database Supabase del piano gratuito.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return Response.json({ error: "CRON_SECRET non configurato" }, { status: 503 });
  const given = (request.headers.get("authorization") ?? "").replace(/^Bearer /, "");
  if (!safeEqual(given, secret)) return Response.json({ error: "Non autorizzato" }, { status: 401 });
  try {
    return Response.json(await sendDueReminders());
  } catch (e) {
    console.error("cron reminders error", e);
    return Response.json({ error: "server" }, { status: 500 });
  }
}
