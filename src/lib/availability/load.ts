import { and, eq, gte, inArray, lte } from "drizzle-orm";
import { DateTime } from "luxon";
import { db as defaultDb, schema, type Db } from "@/db";
import { decryptSecret } from "@/lib/crypto";
import { fetchBusy } from "@/lib/google";
import { computeSlots, type Interval, type Slot } from "./engine";
import { resolveTarget, type EventRow, type UserRow } from "./target";

const { eventTypes, availabilityRules, availabilityOverrides, bookings, attendees, calendarConnections } = schema;

const MIN = 60_000;

export class NotFoundError extends Error {}

type Connection = typeof calendarConnections.$inferSelect;

export type Deps = {
  db?: Db;
  /** Riprogrammazione: la prenotazione che si sta spostando (e le righe dei co-host) non deve bloccare il nuovo slot. */
  excludeBookingId?: string;
  now?: Date;
  /** Eventi "host a scelta": slug della persona scelta da chi prenota. */
  pickHost?: string;
  /** Iniettabile nei test. */
  getGoogleBusy?: (a: {
    refreshToken: string;
    calendarId: string;
    timeMin: Date;
    timeMax: Date;
  }) => Promise<Interval[]>;
};

export type SlotsResult = {
  /** Chi si mostra come "host": la persona per gli eventi personali, il team per quelli di team. */
  host: { name: string; slug: string; timezone: string };
  event: {
    slug: string; title: string; description: string | null; durationMin: number;
    kind: string; capacity: number; customFields: unknown; mode: string;
  };
  /** Persone coinvolte: serve a mostrare "con chi" e, in "host a scelta", a scegliere. */
  hosts: { slug: string; name: string }[];
  /** Uso interno: per ogni slot (ISO), gli id degli host che possono prenderlo. Non va esposto. */
  assign: Record<string, string[]>;
  slots: Slot[];
};

type Ctx = {
  db: Db;
  now: Date;
  event: EventRow;
  excludeBookingId?: string;
  getGoogleBusy: NonNullable<Deps["getGoogleBusy"]>;
};

/** Slot di UN host per l'evento: regole, eccezioni, impegni già presi e calendario Google. */
async function slotsForHost(ctx: Ctx, host: UserRow, connection: Connection | undefined, range: { from: string; to: string }) {
  const { db, event } = ctx;
  // Le date arrivano nel fuso di riferimento dell'evento: l'host può essere in un fuso diverso, quindi allargo di un giorno per lato.
  const wide = {
    from: DateTime.fromISO(range.from).minus({ days: 1 }).toISODate()!,
    to: DateTime.fromISO(range.to).plus({ days: 1 }).toISODate()!,
  };
  const rangeStart = DateTime.fromISO(wide.from, { zone: host.timezone }).startOf("day").toJSDate();
  const rangeEnd = DateTime.fromISO(wide.to, { zone: host.timezone }).plus({ days: 1 }).startOf("day").toJSDate();
  const margin = 24 * 60 * MIN;
  const qStart = new Date(rangeStart.getTime() - margin);
  const qEnd = new Date(rangeEnd.getTime() + margin);

  const [rules, overrides, allHostBookings] = await Promise.all([
    db.select().from(availabilityRules).where(eq(availabilityRules.userId, host.id)),
    db
      .select()
      .from(availabilityOverrides)
      .where(and(eq(availabilityOverrides.userId, host.id), gte(availabilityOverrides.date, wide.from), lte(availabilityOverrides.date, wide.to))),
    db
      .select({
        id: bookings.id,
        parentBookingId: bookings.parentBookingId,
        eventTypeId: bookings.eventTypeId,
        startsAt: bookings.startsAt,
        endsAt: bookings.endsAt,
        bufferBefore: eventTypes.bufferBeforeMin,
        bufferAfter: eventTypes.bufferAfterMin,
      })
      .from(bookings)
      .innerJoin(eventTypes, eq(eventTypes.id, bookings.eventTypeId))
      .where(and(eq(bookings.hostId, host.id), eq(bookings.status, "confirmed"), gte(bookings.startsAt, qStart), lte(bookings.startsAt, qEnd))),
  ]);

  const hostBookings = allHostBookings.filter(
    (b) => b.id !== ctx.excludeBookingId && b.parentBookingId !== ctx.excludeBookingId,
  );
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
      ...(await ctx.getGoogleBusy({
        refreshToken: connection.refreshToken,
        calendarId: connection.calendarId,
        timeMin: qStart,
        timeMax: qEnd,
      })),
    );
  }

  return computeSlots({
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
    now: ctx.now,
    from: wide.from,
    to: wide.to,
  });
}

/**
 * Carica tutto ciò che serve dal DB (e da Google) e calcola gli slot di un evento.
 * Evento personale: gli slot di una persona. Eventi di team:
 *  - round robin: uno slot è offerto se è libero per ALMENO UN host;
 *  - collettivo: solo se è libero per TUTTI gli host;
 *  - host a scelta: gli slot della persona scelta (`pickHost`), nessuno finché non si sceglie.
 */
export async function loadSlots(
  slug: string,
  eventSlug: string,
  range: { from: string; to: string },
  deps: Deps = {},
): Promise<SlotsResult> {
  const db = deps.db ?? defaultDb;
  const getGoogleBusy =
    deps.getGoogleBusy ?? ((a) => fetchBusy({ ...a, refreshToken: decryptSecret(a.refreshToken) }));

  const target = await resolveTarget(db, slug, eventSlug);
  if (!target) {
    const known = (await db.query.users.findFirst({ where: eq(schema.users.slug, slug) })) ?? (await db.query.teams.findFirst({ where: eq(schema.teams.slug, slug) }));
    throw new NotFoundError(known ? "Evento non trovato" : "Host non trovato");
  }
  const { event, team, hosts, primary } = target;
  const ctx: Ctx = { db, now: deps.now ?? new Date(), event, excludeBookingId: deps.excludeBookingId, getGoogleBusy };

  // Finestra richiesta nel fuso di riferimento.
  const winStart = DateTime.fromISO(range.from, { zone: primary.timezone }).startOf("day").toMillis();
  const winEnd = DateTime.fromISO(range.to, { zone: primary.timezone }).plus({ days: 1 }).startOf("day").toMillis();

  let active = event.mode === "host_choice" ? hosts.filter((h) => h.slug === deps.pickHost) : hosts;

  const connections = new Map<string, Connection>();
  if (active.length > 0) {
    const rows = await db.select().from(calendarConnections).where(inArray(calendarConnections.userId, active.map((h) => h.id)));
    for (const c of rows) connections.set(c.userId, c);
  }
  if (team) {
    // Negli eventi di team serve il calendario di ognuno: senza, non si vedono i suoi impegni né si crea il Meet.
    const withCal = active.filter((h) => connections.has(h.id));
    active = event.mode === "collective" && withCal.length < active.length ? [] : withCal;
  }

  const perHost = await Promise.all(
    active.map(async (h) => {
      const all = await slotsForHost(ctx, h, connections.get(h.id), range);
      return { host: h, slots: all.filter((s) => { const t = Date.parse(s.start); return t >= winStart && t < winEnd; }) };
    }),
  );

  const assign: Record<string, string[]> = {};
  const merged = new Map<string, Slot>();
  if (event.mode === "collective") {
    const [first, ...rest] = perHost;
    for (const s of first?.slots ?? []) {
      if (rest.every((o) => o.slots.some((x) => x.start === s.start))) {
        merged.set(s.start, { ...s, seatsLeft: 1 });
        assign[s.start] = perHost.map((p) => p.host.id);
      }
    }
  } else {
    for (const p of perHost) {
      for (const s of p.slots) {
        if (!merged.has(s.start)) merged.set(s.start, s);
        (assign[s.start] ??= []).push(p.host.id);
      }
    }
  }
  const slots = [...merged.values()].sort((a, b) => a.start.localeCompare(b.start));

  return {
    host: team
      ? { name: team.name, slug: team.slug, timezone: primary.timezone }
      : { name: primary.name, slug: primary.slug, timezone: primary.timezone },
    event: {
      slug: event.slug,
      title: event.title,
      description: event.description,
      durationMin: event.durationMin,
      kind: event.kind,
      capacity: event.capacity,
      customFields: event.customFields,
      mode: event.mode,
    },
    hosts: hosts.map((h) => ({ slug: h.slug, name: h.name })),
    assign,
    slots,
  };
}
