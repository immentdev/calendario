import { z } from "zod";
import { clearMemo, limited } from "@/lib/rate-limit";
import { NotFoundError as LoadNotFound } from "@/lib/availability/load";
import { CalendarError, SlotUnavailableError, TooManyBookingsError, ValidationError } from "@/lib/booking";
import { NotActiveError, NotFoundError, NotReschedulableError, rescheduleByToken } from "@/lib/manage";

const Body = z.object({ token: z.string().min(8).max(64), start: z.string().datetime() });

export async function POST(request: Request) {
  const tooMany = limited(request, "manage", 20, 10 * 60_000);
  if (tooMany) return tooMany;
  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success) return Response.json({ error: "Richiesta non valida" }, { status: 400 });
  try {
    const r = await rescheduleByToken(body.data.token, new Date(body.data.start));
    clearMemo();
    return Response.json({ ok: true, manageToken: r.manageToken, start: r.start, end: r.end }, { status: 200 });
  } catch (e) {
    if (e instanceof NotFoundError || e instanceof LoadNotFound) return Response.json({ error: "not_found" }, { status: 404 });
    if (e instanceof NotActiveError) return Response.json({ error: "not_active" }, { status: 409 });
    if (e instanceof NotReschedulableError) return Response.json({ error: "not_reschedulable" }, { status: 409 });
    if (e instanceof SlotUnavailableError) return Response.json({ error: "slot_unavailable" }, { status: 409 });
    if (e instanceof TooManyBookingsError) return Response.json({ error: "too_many" }, { status: 429 });
    if (e instanceof CalendarError) return Response.json({ error: "calendar" }, { status: 503 });
    if (e instanceof ValidationError) return Response.json({ error: "validation", fields: e.fields }, { status: 422 });
    console.error("reschedule error", e);
    return Response.json({ error: "server" }, { status: 500 });
  }
}
