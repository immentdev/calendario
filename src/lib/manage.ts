import { and, eq, gt, isNull, lte, sql, type SQL } from "drizzle-orm";
import { db as defaultDb, schema, type Db } from "@/db";
import {
  createBooking,
  realGoogle,
  type BookingDeps,
  type BookingResult,
  type GoogleClient,
} from "@/lib/booking";
import { cancelledEmail, hostNoticeEmail, reminderEmail } from "@/lib/emails";
import { appUrl } from "@/lib/google";
import { realMailer, trySend, type Mailer } from "@/lib/notify";

const { users, eventTypes, bookings, attendees, calendarConnections, teams } = schema;

export class NotFoundError extends Error {}
/** Già annullata, già passata o prenotazione non più attiva. */
export class NotActiveError extends Error {}
export class NotReschedulableError extends Error {}

export type ManageDeps = {
  db?: Db;
  now?: Date;
  google?: GoogleClient;
  mailer?: Mailer;
};

async function loadCtx(db: Db, cond: SQL | undefined) {
  const [row] = await db
    .select({ attendee: attendees, booking: bookings, event: eventTypes, host: users, team: teams })
    .from(attendees)
    .innerJoin(bookings, eq(bookings.id, attendees.bookingId))
    .innerJoin(eventTypes, eq(eventTypes.id, bookings.eventTypeId))
    .innerJoin(users, eq(users.id, bookings.hostId))
    .leftJoin(teams, eq(teams.id, eventTypes.teamId))
    .where(cond);
  if (!row) return null;
  const connection = await db.query.calendarConnections.findFirst({ where: eq(calendarConnections.userId, row.host.id) });
  return { ...row, connection };
}
type Ctx = NonNullable<Awaited<ReturnType<typeof loadCtx>>>;

const mailCtx = (c: Ctx, to: string, timezone: string) => ({
  to, timezone,
  guestName: c.attendee.name, hostName: c.host.name, eventTitle: c.event.title,
  start: c.booking.startsAt, end: c.booking.endsAt, meetUrl: c.booking.meetUrl,
  manageUrl: `${appUrl()}/b/${c.attendee.manageToken}` as string | null,
});

function assertActive(c: Ctx, now: Date) {
  if (c.attendee.status !== "confirmed" || c.booking.status !== "confirmed" || c.booking.startsAt <= now) {
    throw new NotActiveError("Prenotazione non più modificabile");
  }
}

/** Annulla un partecipante; se era l'ultimo annulla anche lo slot. Google ed email dopo il commit. */
async function cancelAttendee(c: Ctx, deps: Required<Pick<ManageDeps, "db" | "google" | "mailer">>, o: { byHost: boolean; silent: boolean }) {
  const { db, google, mailer } = deps;
  let bookingCancelled = false;
  let remaining: { email: string; name: string }[] = [];

  await db.transaction(async (tx) => {
    const done = await tx
      .update(attendees)
      .set({ status: "cancelled" })
      .where(and(eq(attendees.id, c.attendee.id), eq(attendees.status, "confirmed")))
      .returning({ id: attendees.id });
    if (done.length === 0) throw new NotActiveError("Già annullata");
    remaining = await tx
      .select({ email: attendees.email, name: attendees.name })
      .from(attendees)
      .where(and(eq(attendees.bookingId, c.booking.id), eq(attendees.status, "confirmed")));
    if (remaining.length === 0) {
      await tx.update(bookings).set({ status: "cancelled" }).where(eq(bookings.id, c.booking.id));
      await tx.update(bookings).set({ status: "cancelled" }).where(eq(bookings.parentBookingId, c.booking.id));
      bookingCancelled = true;
    }
  });

  if (c.connection && c.booking.googleEventId) {
    try {
      const base = { refreshToken: c.connection.refreshToken, calendarId: c.connection.calendarId, eventId: c.booking.googleEventId };
      if (bookingCancelled) await google.deleteEvent(base);
      else await google.setGuests({ ...base, guests: remaining });
    } catch (e) {
      // La verità è il DB: l'annullamento resta valido, ma l'evento sul calendario va sistemato a mano.
      console.error("google: evento non aggiornato dopo annullamento", c.booking.googleEventId, e);
    }
  }

  if (!o.silent) {
    const from = { name: c.host.name, email: c.host.email };
    await trySend(mailer, c.connection, from, cancelledEmail(mailCtx(c, c.attendee.email, c.attendee.timezone ?? c.host.timezone), o.byHost));
    if (!o.byHost) {
      await trySend(mailer, c.connection, from, hostNoticeEmail("cancelled", {
        ...mailCtx(c, c.host.email, c.host.timezone), manageUrl: null, guestEmail: c.attendee.email,
      }));
    }
  }
  return { bookingCancelled };
}

const withDefaults = (d: ManageDeps) => ({
  db: d.db ?? defaultDb,
  now: d.now ?? new Date(),
  google: d.google ?? realGoogle,
  mailer: d.mailer ?? realMailer,
});

/** Annullamento da parte dell'ospite, dal link nell'email. */
export async function cancelByToken(token: string, d: ManageDeps = {}) {
  const deps = withDefaults(d);
  const c = await loadCtx(deps.db, eq(attendees.manageToken, token));
  if (!c) throw new NotFoundError("Prenotazione non trovata");
  assertActive(c, deps.now);
  return cancelAttendee(c, deps, { byHost: false, silent: false });
}

/** Annullamento dell'intero slot da parte dell'host (dashboard): avvisa tutti gli iscritti. */
export async function cancelBookingByHost(bookingId: string, hostId: string, d: ManageDeps = {}) {
  const deps = withDefaults(d);
  const { db, google, mailer } = deps;
  const [own] = await db.select().from(bookings).where(and(eq(bookings.id, bookingId), eq(bookings.hostId, hostId)));
  if (!own) throw new NotFoundError("Prenotazione non trovata");
  // Un co-host di un evento collettivo annulla la prenotazione principale (e quindi anche la propria riga).
  const [b] = own.parentBookingId ? await db.select().from(bookings).where(eq(bookings.id, own.parentBookingId)) : [own];
  if (!b) throw new NotFoundError("Prenotazione non trovata");
  if (b.status !== "confirmed" || b.startsAt <= deps.now) throw new NotActiveError("Prenotazione non più modificabile");

  const ctxs: Ctx[] = [];
  const rows = await db.select({ id: attendees.id }).from(attendees).where(and(eq(attendees.bookingId, b.id), eq(attendees.status, "confirmed")));
  for (const r of rows) {
    const c = await loadCtx(db, eq(attendees.id, r.id));
    if (c) ctxs.push(c);
  }

  await db.transaction(async (tx) => {
    await tx.update(attendees).set({ status: "cancelled" }).where(and(eq(attendees.bookingId, b.id), eq(attendees.status, "confirmed")));
    await tx.update(bookings).set({ status: "cancelled" }).where(eq(bookings.id, b.id));
    await tx.update(bookings).set({ status: "cancelled" }).where(eq(bookings.parentBookingId, b.id));
  });

  const conn = ctxs[0]?.connection ?? (await db.query.calendarConnections.findFirst({ where: eq(calendarConnections.userId, b.hostId) }));
  if (conn && b.googleEventId) {
    try {
      await google.deleteEvent({ refreshToken: conn.refreshToken, calendarId: conn.calendarId, eventId: b.googleEventId });
    } catch (e) {
      console.error("google: evento non cancellato", b.googleEventId, e);
    }
  }
  for (const c of ctxs) {
    await trySend(mailer, conn, { name: c.host.name, email: c.host.email }, cancelledEmail(mailCtx(c, c.attendee.email, c.attendee.timezone ?? c.host.timezone), true));
  }
  return { cancelled: ctxs.length };
}

/**
 * Riprogramma una 1:1: libera il vecchio slot (così un anticipo di 15' non confligge con sé stesso),
 * prenota il nuovo con tutte le verifiche normali e, se fallisce, ripristina il vecchio.
 */
export async function rescheduleByToken(
  token: string,
  newStart: Date,
  d: ManageDeps & Pick<BookingDeps, "getGoogleBusy"> = {},
): Promise<BookingResult> {
  const deps = withDefaults(d);
  const { db } = deps;
  const c = await loadCtx(db, eq(attendees.manageToken, token));
  if (!c) throw new NotFoundError("Prenotazione non trovata");
  assertActive(c, deps.now);
  if (c.event.kind !== "one_to_one") throw new NotReschedulableError("Gli eventi di gruppo non si riprogrammano");
  if (c.booking.startsAt.getTime() === newStart.getTime()) throw new NotReschedulableError("Stesso orario");

  const release = () =>
    db.transaction(async (tx) => {
      await tx.update(attendees).set({ status: "cancelled" }).where(eq(attendees.id, c.attendee.id));
      await tx.update(bookings).set({ status: "cancelled" }).where(eq(bookings.id, c.booking.id));
      await tx.update(bookings).set({ status: "cancelled" }).where(eq(bookings.parentBookingId, c.booking.id));
    });
  const restore = () =>
    db.transaction(async (tx) => {
      await tx.update(bookings).set({ status: "confirmed" }).where(eq(bookings.id, c.booking.id));
      await tx.update(bookings).set({ status: "confirmed" }).where(eq(bookings.parentBookingId, c.booking.id));
      await tx.update(attendees).set({ status: "confirmed" }).where(eq(attendees.id, c.attendee.id));
    });

  await release();
  let result: BookingResult;
  try {
    result = await createBooking(
      {
        hostSlug: c.team?.slug ?? c.host.slug, eventSlug: c.event.slug, start: newStart,
        pick: c.event.mode === "host_choice" ? c.host.slug : undefined,
        name: c.attendee.name, email: c.attendee.email, answers: c.attendee.answers,
        timezone: c.attendee.timezone ?? undefined,
      },
      { ...d, db, now: deps.now, google: deps.google, mailer: deps.mailer, replaces: { bookingId: c.booking.id, attendeeId: c.attendee.id, oldStart: c.booking.startsAt, hostId: c.host.id } },
    );
  } catch (e) {
    await restore();
    throw e;
  }

  if (c.connection && c.booking.googleEventId) {
    try {
      await deps.google.deleteEvent({ refreshToken: c.connection.refreshToken, calendarId: c.connection.calendarId, eventId: c.booking.googleEventId });
    } catch (e) {
      console.error("google: vecchio evento non cancellato", c.booking.googleEventId, e);
    }
  }
  return result;
}

/** Promemoria a 24 ore. Un'unica passata, idempotente: `reminder_sent_at` evita i doppioni. */
export async function sendDueReminders(d: ManageDeps = {}, limit = 200) {
  const deps = withDefaults(d);
  const { db, now, mailer } = deps;
  const horizon = new Date(now.getTime() + 24 * 3600_000);

  const due = await db
    .select({ id: attendees.id })
    .from(attendees)
    .innerJoin(bookings, eq(bookings.id, attendees.bookingId))
    .where(
      and(
        eq(attendees.status, "confirmed"),
        eq(bookings.status, "confirmed"),
        isNull(attendees.reminderSentAt),
        gt(bookings.startsAt, now),
        lte(bookings.startsAt, horizon),
        // Chi prenota con meno di 24 ore di anticipo ha appena ricevuto la conferma: niente promemoria.
        sql`${attendees.createdAt} <= ${bookings.startsAt} - interval '24 hours'`,
      ),
    )
    .limit(limit);

  let sent = 0;
  for (const r of due) {
    const c = await loadCtx(db, eq(attendees.id, r.id));
    if (!c) continue;
    const ok = await trySend(
      mailer, c.connection, { name: c.host.name, email: c.host.email },
      reminderEmail(mailCtx(c, c.attendee.email, c.attendee.timezone ?? c.host.timezone)),
    );
    if (ok) {
      await db.update(attendees).set({ reminderSentAt: now }).where(eq(attendees.id, c.attendee.id));
      sent++;
    }
  }
  return { due: due.length, sent };
}

