import { redirect } from "next/navigation";
import { connection } from "next/server";
import { and, asc, eq, gt, inArray } from "drizzle-orm";
import { auth, signOut } from "@/auth";
import { db, schema } from "@/db";
import { formatWhen } from "@/lib/emails";
import { CancelBookingButton } from "./cancel-button";

// Pagina legata alla sessione: si genera a ogni richiesta (vedi docs: authentication-with-cache-components).
export const instant = false;

export const metadata = { title: "Dashboard · Imment Calendario" };

const FLASH: Record<string, { ok: boolean; text: string }> = {
  connected: { ok: true, text: "Google Calendar collegato." },
  denied: { ok: false, text: "Collegamento annullato: non hai concesso l'accesso al calendario." },
  state: { ok: false, text: "Collegamento non riuscito (sessione scaduta). Riprova." },
  error: { ok: false, text: "Collegamento non riuscito. Riprova tra poco." },
};

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ google?: string }> }) {
  await connection();
  const session = await auth();
  if (!session?.user) redirect("/login");
  const { google } = await searchParams;
  const flash = google ? FLASH[google] : undefined;

  const upcoming = await db
    .select({ id: schema.bookings.id, startsAt: schema.bookings.startsAt, endsAt: schema.bookings.endsAt, meetUrl: schema.bookings.meetUrl, title: schema.eventTypes.title })
    .from(schema.bookings)
    .innerJoin(schema.eventTypes, eq(schema.eventTypes.id, schema.bookings.eventTypeId))
    .where(and(eq(schema.bookings.hostId, session.user.id), eq(schema.bookings.status, "confirmed"), gt(schema.bookings.startsAt, new Date())))
    .orderBy(asc(schema.bookings.startsAt))
    .limit(50);
  const guests = upcoming.length
    ? await db.select().from(schema.attendees).where(and(inArray(schema.attendees.bookingId, upcoming.map((u) => u.id)), eq(schema.attendees.status, "confirmed")))
    : [];
  const hostTz = (await db.query.users.findFirst({ where: eq(schema.users.id, session.user.id) }))?.timezone ?? "Europe/Rome";

  const [connected, events] = await Promise.all([
    db.query.calendarConnections.findFirst({ where: eq(schema.calendarConnections.userId, session.user.id) }),
    db.select().from(schema.eventTypes).where(eq(schema.eventTypes.ownerId, session.user.id)),
  ]);

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-8">
      <header className="flex items-center justify-between">
        <h1 className="heading text-2xl">Ciao {session.user.name}</h1>
        <form
          action={async () => {
            "use server";
            await signOut({ redirectTo: "/login" });
          }}
        >
          <button className="link text-sm">Esci</button>
        </form>
      </header>

      {flash && (
        <p role="status" className={`mt-6 rounded border p-3 text-sm ${flash.ok ? "border-imm-teal-dark bg-imm-teal-light/30 text-imm-blue-dark" : "border-imm-magenta-dark bg-imm-magenta-light/15 text-imm-magenta-dark"}`}>
          {flash.text}
        </p>
      )}

      <section className="mt-8 card p-4">
        <h2 className="font-medium">Google Calendar</h2>
        {connected ? (
          <p className="mt-2 text-sm text-imm-blue-dark">
            Collegato. Gli impegni sul tuo calendario bloccano gli slot e le prenotazioni creano l&apos;evento con Meet.{" "}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- redirect OAuth verso Google: serve navigazione piena */}
            <a className="link" href="/api/google/connect">Ricollega</a>
          </p>
        ) : (
          <>
            <p className="mt-2 text-sm text-imm-blue-dark">
              Non collegato: le prenotazioni vengono registrate ma non compaiono sul tuo calendario e non c&apos;è il link Meet.
            </p>
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- redirect OAuth verso Google: serve navigazione piena */}
            <a href="/api/google/connect" className="btn-primary mt-3">
              Collega Google Calendar
            </a>
          </>
        )}
      </section>

      <section className="mt-6 card p-4">
        <h2 className="font-medium">Prossimi appuntamenti</h2>
        {upcoming.length === 0 && <p className="mt-2 text-sm text-imm-blue-mid">Nessun appuntamento in programma.</p>}
        <ul className="mt-2 divide-y divide-imm-neutral-mid">
          {upcoming.map((u) => {
            const g = guests.filter((x) => x.bookingId === u.id);
            return (
              <li key={u.id} className="py-3 text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium capitalize">{formatWhen(u.startsAt, u.endsAt, hostTz)}</span>
                  <CancelBookingButton bookingId={u.id} attendees={g.length} />
                </div>
                <div className="text-imm-blue-dark">{u.title}</div>
                <ul className="mt-1 text-imm-blue-mid">
                  {g.map((a) => (
                    <li key={a.id}>
                      {a.name} · {a.email}
                      {Object.entries(a.answers).filter(([, v]) => v !== "" && v !== false).length > 0 && (
                        <span className="text-imm-blue-mid"> — {Object.values(a.answers).filter((v) => v !== "" && v !== false).map((v) => (v === true ? "sì" : v)).join(" · ")}</span>
                      )}
                    </li>
                  ))}
                </ul>
                {u.meetUrl && <a className="link" href={u.meetUrl}>Link Meet</a>}
              </li>
            );
          })}
        </ul>
      </section>

      <section className="mt-6 card p-4">
        <h2 className="font-medium">Le tue pagine di prenotazione</h2>
        <ul className="mt-2 space-y-1 text-sm">
          {events.map((e) => (
            <li key={e.id}>
              <a className="link" href={`/${session.user.slug}/${e.slug}`}>/{session.user.slug}/{e.slug}</a>
              <span className="text-imm-blue-mid"> · {e.title}{e.active ? "" : " (disattivo)"}</span>
            </li>
          ))}
          {events.length === 0 && <li className="text-imm-blue-mid">Nessun tipo di evento ancora.</li>}
        </ul>
      </section>
    </main>
  );
}
