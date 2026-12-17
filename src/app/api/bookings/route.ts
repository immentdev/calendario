import { z } from "zod";
import {
  AlreadyBookedError,
  CalendarError,
  SlotUnavailableError,
  TooManyBookingsError,
  ValidationError,
  createBooking,
} from "@/lib/booking";
import { NotFoundError } from "@/lib/availability/load";
import { clearMemo, limited } from "@/lib/rate-limit";

const Body = z.object({
  host: z.string().min(1),
  event: z.string().min(1),
  pick: z.string().max(60).optional(),
  start: z.string().datetime(),
  name: z.string(),
  email: z.string(),
  answers: z.record(z.string(), z.union([z.string(), z.boolean()])).optional(),
  timezone: z.string().max(64).optional(),
  /** Honeypot: i bot compilano tutti i campi, le persone non lo vedono. */
  website: z.string().optional(),
});

export async function POST(request: Request) {
  const tooMany = limited(request, "bookings", 10, 10 * 60_000);
  if (tooMany) return tooMany;
  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success) return Response.json({ error: "Richiesta non valida" }, { status: 400 });
  if (body.data.website) return Response.json({ error: "Richiesta non valida" }, { status: 400 });

  try {
    const r = await createBooking({
      hostSlug: body.data.host,
      eventSlug: body.data.event,
      pick: body.data.pick,
      start: new Date(body.data.start),
      name: body.data.name,
      email: body.data.email,
      answers: body.data.answers ?? {},
      timezone: body.data.timezone,
    });
    clearMemo(); // gli slot appena presi non devono riapparire dalla cache
    return Response.json({ ok: true, manageToken: r.manageToken, start: r.start, end: r.end, meetUrl: r.meetUrl }, { status: 201 });
  } catch (e) {
    if (e instanceof ValidationError) return Response.json({ error: "validation", fields: e.fields }, { status: 422 });
    if (e instanceof SlotUnavailableError) return Response.json({ error: "slot_unavailable" }, { status: 409 });
    if (e instanceof AlreadyBookedError) return Response.json({ error: "already_booked" }, { status: 409 });
    if (e instanceof TooManyBookingsError) return Response.json({ error: "too_many" }, { status: 429 });
    if (e instanceof NotFoundError) return Response.json({ error: "not_found" }, { status: 404 });
    if (e instanceof CalendarError) return Response.json({ error: "calendar" }, { status: 503 });
    console.error("booking error", e);
    return Response.json({ error: "server" }, { status: 500 });
  }
}
