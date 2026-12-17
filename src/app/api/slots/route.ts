import { DateTime } from "luxon";
import { z } from "zod";
import { NotFoundError, loadSlots } from "@/lib/availability/load";
import { limited, memo } from "@/lib/rate-limit";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Query = z.object({
  host: z.string().min(1),
  event: z.string().min(1),
  /** "Host a scelta": slug della persona scelta. */
  pick: z.string().max(60).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
});

const MAX_RANGE_DAYS = 42;

/** GET /api/slots?host=slug&event=slug&from=YYYY-MM-DD&to=YYYY-MM-DD  (date nel fuso dell'host) */
export async function GET(request: Request) {
  const tooMany = limited(request, "slots", 60, 60_000);
  if (tooMany) return tooMany;
  const parsed = Query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) {
    return Response.json({ error: "Parametri non validi" }, { status: 400 });
  }
  const { host, event, pick } = parsed.data;
  const today = DateTime.now().toISODate()!;
  const from = parsed.data.from ?? today;
  const to = parsed.data.to ?? DateTime.fromISO(from).plus({ days: 13 }).toISODate()!;

  const span = DateTime.fromISO(to).diff(DateTime.fromISO(from), "days").days;
  if (!(span >= 0) || span >= MAX_RANGE_DAYS) {
    return Response.json({ error: `Intervallo non valido (massimo ${MAX_RANGE_DAYS} giorni)` }, { status: 400 });
  }

  try {
    const { assign: _assign, ...result } = await memo(`${host}|${event}|${pick}|${from}|${to}`, 5_000, () => loadSlots(host, event, { from, to }, { pickHost: pick }));
    void _assign; // gli id interni degli host non escono dall'API
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    if (e instanceof NotFoundError) return Response.json({ error: e.message }, { status: 404 });
    console.error("slots error", e);
    // Per esempio Google non raggiungibile: meglio nessuno slot che slot sbagliati.
    return Response.json({ error: "Disponibilità temporaneamente non calcolabile" }, { status: 503 });
  }
}
