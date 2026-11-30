import { and, eq, gte, inArray, lte } from "drizzle-orm";
import { DateTime } from "luxon";
import { db as defaultDb, schema, type Db } from "@/db";
import { decryptSecret } from "@/lib/crypto";
import { fetchBusy } from "@/lib/google";
import { computeSlots, type Interval, type Slot } from "./engine";

const { users, eventTypes, availabilityRules, availabilityOverrides, bookings, attendees, calendarConnections } =
  schema;

const MIN = 60_000;

export class NotFoundError extends Error {}

export type Deps = {
  db?: Db;
  /** Riprogrammazione: la prenotazione che si sta spostando non deve bloccare il nuovo slot. */
  excludeBookingId?: string;
  now?: Date;
  /** Iniettabile nei test. */
  getGoogleBusy?: (a: {
    refreshToken: string;
    calendarId: string;
    timeMin: Date;
    timeMax: Date;
  }) => Promise<Interval[]>;
};

export type SlotsResult = {
  host: { name: string; slug: string; timezone: string };
  event: { slug: string; title: string; description: string | null; durationMin: number; kind: string; capacity: number; customFields: unknown };
  slots: Slot[];
};

/** Carica tutto ciò che serve dal DB (e da Google) e calcola gli slot di un evento. */
export async function loadSlots(
  hostSlug: string,
  eventSlug: string,
  range: { from: string; to: string },
  deps: Deps = {},
): Promise<SlotsResult> {
  const db = deps.db ?? defaultDb;
  const now = deps.now ?? new Date();
  const getGoogleBusy =
    deps.getGoogleBusy ?? ((a) => fetchBusy({ ...a, refreshToken: decryptSecret(a.refreshToken) }));

  const host = await db.query.users.findFirst({ where: eq(users.slug, hostSlug) });
  if (!host) throw new NotFoundError("Host non trovato");
  const event = await db.query.eventTypes.findFirst({
    where: and(eq(eventTypes.ownerId, host.id), eq(eventTypes.slug, eventSlug), eq(eventTypes.active, true)),
  });
  if (!event) throw new NotFoundError("Evento non trovato");

  // Finestra UTC da interrogare: i giorni richiesti nel fuso dell'host, con margine per i buffer.
  const rangeStart = DateTime.fromISO(range.from, { zone: host.timezone }).startOf("day").toJSDate();
  const rangeEnd = DateTime.fromISO(range.to, { zone: host.timezone }).plus({ days: 1 }).startOf("day").toJSDate();
  const margin = 24 * 60 * MIN;
  const qStart = new Date(rangeStart.getTime() - margin);
  const qEnd = new Date(rangeEnd.getTime() + margin);

  const [rules, overrides, allHostBookings, connection] = await Promise.all([
    db.select().from(availabilityRules).where(eq(availabilityRules.userId, host.id)),
    db
      .select()
      .from(availabilityOverrides)
      .where(and(eq(availabilityOverrides.userId, host.id), gte(availabilityOverrides.date, range.from), lte(availabilityOverrides.date, range.to))),
    db
      .select({
        id: bookings.id,
        eventTypeId: bookings.eventTypeId,
        startsAt: bookings.startsAt,
        endsAt: bookings.endsAt,
        bufferBefore: eventTypes.bufferBeforeMin,
        bufferAfter: eventTypes.bufferAfterMin,
      })
      .from(bookings)
      .innerJoin(eventTypes, eq(eventTypes.id, bookings.eventTypeId))
      .where(and(eq(bookings.hostId, host.id), eq(bookings.status, "confirmed"), gte(bookings.startsAt, qStart), lte(bookings.startsAt, qEnd))),
    db.query.calendarConnections.findFirst({ where: eq(calendarConnections.userId, host.id) }),
  ]);

  const hostBookings = allHostBookings.filter((b) => b.id !== deps.excludeBookingId);
  const sameIds = hostBookings.filter((b) => b.eventTypeId === event.id).map((b) => b.id);
  const counts = new Map<string, number>();
  if (sameIds.length > 0) {
    const rows = await db
      .select({ bookingId: attendees.bookingId })
      .from(attendees)
      .where(and(inArray(attendees.bookingId, sameIds), eq(attendees.status, "confirmed")));
    for (const r of rows) counts.set(r.bookingId, (counts.get(r.bookingId) ?? 0) + 1);
  }

  const busy: Interval[] = hostBookings
    .filter((b) => b.eventTypeId !== event.id)
    .map((b) => ({
      start: new Date(b.startsAt.getTime() - b.bufferBefore * MIN),
      end: new Date(b.endsAt.getTime() + b.bufferAfter * MIN),
    }));

  if (connection) {
    busy.push(
      ...(await getGoogleBusy({
        refreshToken: connection.refreshToken,
        calendarId: connection.calendarId,
        timeMin: qStart,
        timeMax: qEnd,
      })),
    );
  }

  const slots = computeSlots({
    timezone: host.timezone,
    rules,
    overrides: overrides.map((o) => ({ date: o.date, startMinute: o.startMinute, endMinute: o.endMinute })),
    durationMin: event.durationMin,
    bufferBeforeMin: event.bufferBeforeMin,
    bufferAfterMin: event.bufferAfterMin,
    minNoticeMin: event.minNoticeMin,
    maxDaysAhead: event.maxDaysAhead,
    dailyLimit: event.dailyLimit,
    capacity: event.capacity,
    busy,
    sameEventBookings: hostBookings
      .filter((b) => b.eventTypeId === event.id)
      .map((b) => ({ start: b.startsAt, attendeeCount: counts.get(b.id) ?? 0 })),
    now,
    from: range.from,
    to: range.to,
  });

  return {
    host: { name: host.name, slug: host.slug, timezone: host.timezone },
    event: {
      slug: event.slug,
      title: event.title,
      description: event.description,
      durationMin: event.durationMin,
      kind: event.kind,
      capacity: event.capacity,
      customFields: event.customFields,
    },
    slots,
  };
}
