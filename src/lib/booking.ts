import { and, eq, gt, gte, inArray, ne, sql } from "drizzle-orm";
import { DateTime } from "luxon";
import { z } from "zod";
import { db as defaultDb, schema, type Db } from "@/db";
import { loadSlots, NotFoundError, type Deps as LoadDeps } from "@/lib/availability/load";
import { resolveTarget, type EventRow, type UserRow } from "@/lib/availability/target";
import { decryptSecret } from "@/lib/crypto";
import { bookedEmail, hostNoticeEmail, rescheduledEmail } from "@/lib/emails";
import { realMailer, trySend, type Mailer } from "@/lib/notify";
import { appUrl } from "@/lib/google";
import {
  createCalendarEvent,
  deleteCalendarEvent,
  setEventGuests,
  type CreatedEvent,
  type GuestInput,
} from "@/lib/google";

const { users, eventTypes, bookings, attendees, calendarConnections, teams } = schema;

export class SlotUnavailableError extends Error {}
export class AlreadyBookedError extends Error {}
export class TooManyBookingsError extends Error {}
export class CalendarError extends Error {}
export class ValidationError extends Error {
  constructor(public fields: Record<string, string>) {
    super("Dati non validi");
  }
}

export const MAX_ACTIVE_BOOKINGS_PER_EMAIL = 3;

export type GoogleClient = {
  createEvent: (a: {
    refreshToken: string;
    calendarId: string;
    title: string;
    description?: string | null;
    start: Date;
    end: Date;
    timezone: string;
    guests: GuestInput[];
    requestId: string;
  }) => Promise<CreatedEvent>;
  setGuests: (a: { refreshToken: string; calendarId: string; eventId: string; guests: GuestInput[] }) => Promise<void>;
  deleteEvent: (a: { refreshToken: string; calendarId: string; eventId: string }) => Promise<void>;
};

export const realGoogle: GoogleClient = {
  createEvent: (a) => createCalendarEvent({ ...a, refreshToken: decryptSecret(a.refreshToken) }),
  setGuests: (a) => setEventGuests({ ...a, refreshToken: decryptSecret(a.refreshToken) }),
  deleteEvent: (a) => deleteCalendarEvent({ ...a, refreshToken: decryptSecret(a.refreshToken) }),
};

export type BookingDeps = LoadDeps & {
  google?: GoogleClient;
  mailer?: Mailer;
  /** Riprogrammazione: la vecchia prenotazione/partecipante da ignorare nei controlli. */
  replaces?: { bookingId: string; attendeeId: string; oldStart: Date; /** Round robin: si prova prima con lo stesso host di prima. */ hostId?: string };
};

const validZone = (tz: string) => DateTime.local().setZone(tz).isValid;

const Input = z.object({
  /** Slug dell'utente (evento personale) o del team (evento di team). */
  hostSlug: z.string().min(1),
  eventSlug: z.string().min(1),
  /** Eventi "host a scelta": slug della persona scelta. */
  pick: z.string().max(60).optional(),
  start: z.date(),
  name: z.string().trim().min(1, "Inserisci il nome").max(120),
  email: z.string().trim().toLowerCase().email("Email non valida").max(200),
  answers: z.record(z.string(), z.union([z.string(), z.boolean()])).default({}),
  /** Fuso IANA dell'ospite; se assente o non valido si usa quello dell'host. */
  timezone: z.string().max(64).optional(),
});
export type BookingInput = z.input<typeof Input>;

export type BookingResult = {
  bookingId: string;
  attendeeId: string;
  manageToken: string;
  start: string;
  end: string;
  meetUrl: string | null;
  hostName: string;
  eventTitle: string;
};

/** Codice SQLSTATE dell'errore Postgres, anche se avvolto da Drizzle (`cause`). */
export function pgCode(e: unknown): string | undefined {
  for (let cur: unknown = e, i = 0; cur && i < 5; i++) {
    const code = (cur as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
    cur = (cur as { cause?: unknown }).cause;
  }
  return undefined;
}
const EXCLUSION_VIOLATION = "23P01";
const UNIQUE_VIOLATION = "23505";

function cleanAnswers(
  fields: schema.CustomField[],
  raw: Record<string, string | boolean>,
): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  const errors: Record<string, string> = {};
  for (const f of fields) {
    const v = raw[f.key];
    if (f.type === "checkbox") {
      const checked = v === true || v === "true";
      if (f.required && !checked) errors[f.key] = "Campo obbligatorio";
      out[f.key] = checked;
      continue;
    }
    const text = typeof v === "string" ? v.trim().slice(0, 2000) : "";
    if (!text) {
      if (f.required) errors[f.key] = "Campo obbligatorio";
      continue;
    }
    if (f.type === "select" && !(f.options ?? []).includes(text)) {
      errors[f.key] = "Scelta non valida";
      continue;
    }
    out[f.key] = text;
  }
  if (Object.keys(errors).length) throw new ValidationError(errors);
  return out;
}

/** Round robin: in che ordine provare gli host candidati per uno slot. */
async function orderRoundRobin(db: Db, event: EventRow, hosts: UserRow[], candidateIds: string[], now: Date, preferId?: string) {
  const byId = new Map(hosts.map((h, i) => [h.id, { h, i }]));
  const ids = candidateIds.filter((id) => byId.has(id));
  const counts = new Map<string, number>();
  if (event.rrStrategy === "balanced" && ids.length > 1) {
    // Distribuzione equa: meno appuntamenti negli ultimi 30 giorni e in futuro = prima in coda.
    const since = new Date(now.getTime() - 30 * 24 * 3600_000);
    const rows = await db
      .select({ hostId: bookings.hostId, n: sql<number>`count(*)::int` })
      .from(bookings)
      .where(and(eq(bookings.eventTypeId, event.id), eq(bookings.status, "confirmed"), sql`${bookings.parentBookingId} is null`, gte(bookings.startsAt, since), inArray(bookings.hostId, ids)))
      .groupBy(bookings.hostId);
    for (const r of rows) counts.set(r.hostId, r.n);
  }
  ids.sort((a, b) => (counts.get(a) ?? 0) - (counts.get(b) ?? 0) || byId.get(a)!.i - byId.get(b)!.i);
  if (preferId && ids.includes(preferId)) ids.splice(0, 0, ...ids.splice(ids.indexOf(preferId), 1));
  return ids.map((id) => byId.get(id)!.h);
}

export async function createBooking(raw: BookingInput, deps: BookingDeps = {}): Promise<BookingResult> {
  const parsed = Input.safeParse(raw);
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const i of parsed.error.issues) fields[String(i.path[0] ?? "form")] = i.message;
    throw new ValidationError(fields);
  }
  const input = parsed.data;
  const db: Db = deps.db ?? defaultDb;
  const google = deps.google ?? realGoogle;
  const mailer = deps.mailer ?? realMailer;
  const now = deps.now ?? new Date();

  const target = await resolveTarget(db, input.hostSlug, input.eventSlug);
  if (!target) throw new NotFoundError("Evento non trovato");
  const { event, team } = target;

  const answers = cleanAnswers(event.customFields, input.answers);
  const guestTz = input.timezone && validZone(input.timezone) ? input.timezone : target.primary.timezone;

  // 1) Lo slot deve essere uno di quelli che il motore offre ORA (include i calendari Google di tutti gli host).
  const day = DateTime.fromJSDate(input.start, { zone: target.primary.timezone }).toISODate()!;
  const offered = await loadSlots(input.hostSlug, input.eventSlug, { from: day, to: day }, { ...deps, pickHost: input.pick, excludeBookingId: deps.replaces?.bookingId });
  const slot = offered.slots.find((s) => s.start === input.start.toISOString());
  const candidateIds = offered.assign[input.start.toISOString()] ?? [];
  if (!slot || slot.seatsLeft <= 0 || candidateIds.length === 0) throw new SlotUnavailableError("Slot non più disponibile");
  const end = new Date(slot.end);

  // Chi sarà l'host principale (e, negli eventi collettivi, chi lo affianca).
  let leads: UserRow[];
  let cohosts: UserRow[] = [];
  if (event.mode === "collective") {
    leads = [target.hosts[0]];
    cohosts = target.hosts.slice(1);
  } else if (event.mode === "round_robin") {
    leads = await orderRoundRobin(db, event, target.hosts, candidateIds, now, deps.replaces?.hostId);
  } else {
    leads = target.hosts.filter((h) => candidateIds.includes(h.id));
  }
  if (leads.length === 0) throw new SlotUnavailableError("Slot non più disponibile");

  // 2) Anti-abuso: poche prenotazioni future attive per la stessa email (con lo stesso host, o con lo stesso evento di team).
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(attendees)
    .innerJoin(bookings, eq(bookings.id, attendees.bookingId))
    .where(
      and(
        team ? eq(bookings.eventTypeId, event.id) : eq(bookings.hostId, target.primary.id),
        eq(attendees.email, input.email),
        deps.replaces ? ne(attendees.id, deps.replaces.attendeeId) : undefined,
        eq(attendees.status, "confirmed"),
        eq(bookings.status, "confirmed"),
        gt(bookings.startsAt, now),
      ),
    );
  if (n >= MAX_ACTIVE_BOOKINGS_PER_EMAIL) throw new TooManyBookingsError("Troppe prenotazioni attive");

  // 3) Scrittura atomica. Il vincolo di esclusione del DB è l'ultima difesa dalle doppie prenotazioni:
  //    nel round robin, se il primo candidato è stato appena occupato si prova il successivo.
  let bookingId = "";
  let attendeeId = "";
  let manageToken = "";
  let joined = false;
  let existingGoogle: { googleEventId: string | null; meetUrl: string | null } = { googleEventId: null, meetUrl: null };

  const tryLead = async (host: UserRow): Promise<boolean> => {
    for (let attempt = 0; ; attempt++) {
      try {
        await db.transaction(async (tx) => {
          let booking: { id: string; googleEventId: string | null; meetUrl: string | null } | undefined;
          joined = false;

          if (event.capacity > 1) {
            // Webinar: si entra in uno slot esistente se c'è posto (riga bloccata per evitare overbooking).
            const [existing] = await tx
              .select({ id: bookings.id, googleEventId: bookings.googleEventId, meetUrl: bookings.meetUrl })
              .from(bookings)
              .where(and(eq(bookings.eventTypeId, event.id), eq(bookings.startsAt, input.start), eq(bookings.status, "confirmed")))
              .for("update");
            if (existing) {
              const [{ taken }] = await tx
                .select({ taken: sql<number>`count(*)::int` })
                .from(attendees)
                .where(and(eq(attendees.bookingId, existing.id), eq(attendees.status, "confirmed")));
              if (taken >= event.capacity) throw new SlotUnavailableError("Posti esauriti");
              booking = existing;
              joined = true;
            }
          }

          if (!booking) {
            const [created] = await tx
              .insert(bookings)
              .values({ eventTypeId: event.id, hostId: host.id, startsAt: input.start, endsAt: end })
              .returning({ id: bookings.id, googleEventId: bookings.googleEventId, meetUrl: bookings.meetUrl });
            booking = created;
            // Evento collettivo: una riga "ombra" per ogni co-host, così il vincolo anti-sovrapposizione vale anche per loro.
            if (cohosts.length > 0) {
              await tx.insert(bookings).values(
                cohosts.map((c) => ({ eventTypeId: event.id, hostId: c.id, startsAt: input.start, endsAt: end, parentBookingId: created.id })),
              );
            }
          }

          // Se l'iscritto aveva annullato prima, riattiva la riga invece di duplicarla.
          const [prev] = await tx
            .select()
            .from(attendees)
            .where(and(eq(attendees.bookingId, booking.id), eq(attendees.email, input.email)));
          if (prev && prev.status === "confirmed") throw new AlreadyBookedError("Già prenotato");
          const [att] = prev
            ? await tx.update(attendees).set({ status: "confirmed", name: input.name, answers, timezone: guestTz }).where(eq(attendees.id, prev.id)).returning()
            : await tx.insert(attendees).values({ bookingId: booking.id, name: input.name, email: input.email, answers, timezone: guestTz }).returning();

          bookingId = booking.id;
          attendeeId = att.id;
          manageToken = att.manageToken;
          existingGoogle = { googleEventId: booking.googleEventId, meetUrl: booking.meetUrl };
        });
        return true;
      } catch (e) {
        const code = pgCode(e);
        if (code === EXCLUSION_VIOLATION) {
          // Webinar: un altro iscritto ha creato lo slot un attimo prima di noi -> riprova come "entra".
          if (event.capacity > 1 && attempt < 2) continue;
          return false;
        }
        if (code === UNIQUE_VIOLATION) throw new AlreadyBookedError("Già prenotato");
        throw e;
      }
    }
  };

  let lead: UserRow | null = null;
  for (const candidate of leads) {
    if (await tryLead(candidate)) {
      lead = candidate;
      break;
    }
  }
  if (!lead) throw new SlotUnavailableError("Slot appena occupato");
  const host = lead;
  const hostLabel = [host, ...cohosts].map((h) => h.name).join(" e ");

  // 4) Evento Google con Meet, sul calendario dell'host principale (i co-host sono invitati).
  //    Se l'host ha il calendario collegato e Google fallisce, annulliamo:
  //    una prenotazione assente dal calendario dell'host è un conflitto in attesa di succedere.
  const connection = await db.query.calendarConnections.findFirst({ where: eq(calendarConnections.userId, host.id) });
  let meetUrl: string | null = existingGoogle.meetUrl;

  if (connection) {
    try {
      if (joined && existingGoogle.googleEventId) {
        const rows = await db
          .select({ email: attendees.email, name: attendees.name })
          .from(attendees)
          .where(and(eq(attendees.bookingId, bookingId), eq(attendees.status, "confirmed")));
        await google.setGuests({
          refreshToken: connection.refreshToken,
          calendarId: connection.calendarId,
          eventId: existingGoogle.googleEventId,
          guests: rows,
        });
      } else if (!joined) {
        const created = await google.createEvent({
          refreshToken: connection.refreshToken,
          calendarId: connection.calendarId,
          title: `${event.title} — ${input.name}`.slice(0, 200),
          description: describe(event.description, answers, event.customFields),
          start: input.start,
          end,
          timezone: host.timezone,
          guests: [{ email: input.email, name: input.name }, ...cohosts.map((c) => ({ email: c.email, name: c.name }))],
          requestId: bookingId,
        });
        meetUrl = created.meetUrl;
        await db.update(bookings).set({ googleEventId: created.eventId, meetUrl }).where(eq(bookings.id, bookingId));
      }
    } catch (e) {
      console.error("google booking error", e);
      await db.update(attendees).set({ status: "cancelled" }).where(eq(attendees.id, attendeeId));
      if (!joined) {
        await db.update(bookings).set({ status: "cancelled" }).where(eq(bookings.id, bookingId));
        await db.update(bookings).set({ status: "cancelled" }).where(eq(bookings.parentBookingId, bookingId));
      }
      throw new CalendarError("Impossibile creare l'evento sul calendario");
    }
  }

  // 5) Email (non bloccanti): conferma all'ospite e avviso all'host principale.
  const ctx = {
    guestName: input.name, hostName: hostLabel, eventTitle: event.title,
    start: input.start, end, meetUrl, manageUrl: `${appUrl()}/b/${manageToken}`,
  };
  const from = { name: host.name, email: host.email };
  const guestMail = (deps.replaces ? rescheduledEmail : bookedEmail)({ ...ctx, to: input.email, timezone: guestTz });
  await trySend(mailer, connection, from, guestMail);
  await trySend(
    mailer, connection, from,
    hostNoticeEmail(deps.replaces ? "rescheduled" : "booked", {
      ...ctx, to: host.email, timezone: host.timezone, manageUrl: null, guestEmail: input.email,
      answers: describe(null, answers, event.customFields),
    }),
  );

  return {
    bookingId,
    attendeeId,
    manageToken,
    start: input.start.toISOString(),
    end: end.toISOString(),
    meetUrl,
    hostName: hostLabel,
    eventTitle: event.title,
  };
}

export function describe(
  base: string | null,
  answers: Record<string, string | boolean>,
  fields: schema.CustomField[],
): string {
  const lines = fields
    .filter((f) => answers[f.key] !== undefined && answers[f.key] !== "")
    .map((f) => `${f.label}: ${answers[f.key] === true ? "sì" : answers[f.key] === false ? "no" : answers[f.key]}`);
  return [base, lines.join("\n")].filter(Boolean).join("\n\n");
}

// Usato dalla pagina di conferma: i dati di una prenotazione dal token dell'ospite.
export async function getBookingByToken(token: string, db: Db = defaultDb) {
  const [row] = await db
    .select({
      attendeeName: attendees.name,
      attendeeEmail: attendees.email,
      attendeeStatus: attendees.status,
      attendeeTimezone: attendees.timezone,
      attendeeId: attendees.id,
      bookingId: bookings.id,
      eventKind: eventTypes.kind,
      eventMode: eventTypes.mode,
      hostSlug: users.slug,
      teamSlug: teams.slug,
      eventSlug: eventTypes.slug,
      startsAt: bookings.startsAt,
      endsAt: bookings.endsAt,
      bookingStatus: bookings.status,
      meetUrl: bookings.meetUrl,
      eventTitle: eventTypes.title,
      hostName: users.name,
      hostTimezone: users.timezone,
    })
    .from(attendees)
    .innerJoin(bookings, eq(bookings.id, attendees.bookingId))
    .innerJoin(eventTypes, eq(eventTypes.id, bookings.eventTypeId))
    .innerJoin(users, eq(users.id, bookings.hostId))
    .leftJoin(teams, eq(teams.id, eventTypes.teamId))
    .where(eq(attendees.manageToken, token));
  if (!row) return null;
  // Eventi collettivi: i nomi di tutti gli host.
  let hostName = row.hostName;
  if (row.eventMode === "collective") {
    const others = await db
      .select({ name: users.name })
      .from(bookings)
      .innerJoin(users, eq(users.id, bookings.hostId))
      .where(eq(bookings.parentBookingId, row.bookingId));
    hostName = [row.hostName, ...others.map((o) => o.name)].join(" e ");
  }
  return {
    ...row,
    hostName,
    /** Primo pezzo dell'indirizzo pubblico dell'evento: team o persona. */
    publicSlug: row.teamSlug ?? row.hostSlug,
    /** "Host a scelta": la persona scelta va ripassata al motore degli slot. */
    pick: row.eventMode === "host_choice" ? row.hostSlug : undefined,
  };
}
