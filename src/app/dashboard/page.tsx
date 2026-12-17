import { redirect } from "next/navigation";
import { connection } from "next/server";
import { and, asc, eq, gt, inArray } from "drizzle-orm";
import { auth, signOut } from "@/auth";
import { db, schema } from "@/db";
import { listEventsFor } from "@/lib/teams";
import { formatWhen } from "@/lib/emails";
import Link from "next/link";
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
    .select({ id: schema.bookings.id, parentId: schema.bookings.parentBookingId, startsAt: schema.bookings.startsAt, endsAt: schema.bookings.endsAt, meetUrl: schema.bookings.meetUrl, title: schema.eventTypes.title })
    .from(schema.bookings)
    .innerJoin(schema.eventTypes, eq(schema.eventTypes.id, schema.bookings.eventTypeId))
    .where(and(eq(schema.bookings.hostId, session.user.id), eq(schema.bookings.status, "confirmed"), gt(schema.bookings.startsAt, new Date())))
    .orderBy(asc(schema.bookings.startsAt))
    .limit(50);
  const guests = upcoming.length
    ? await db.select().from(schema.attendees).where(and(inArray(schema.attendees.bookingId, upcoming.map((u) => u.parentId ?? u.id)), eq(schema.attendees.status, "confirmed")))
    : [];
  const hostTz = (await db.query.users.findFirst({ where: eq(schema.users.id, session.user.id) }))?.timezone ?? "Europe/Rome";

  const rulesCount = (await db.select({ id: schema.availabilityRules.id }).from(schema.availabilityRules).where(eq(schema.availabilityRules.userId, session.user.id)).limit(1)).length;
  const [connected, events] = await Promise.all([
    db.query.calendarConnections.findFirst({ where: eq(schema.calendarConnections.userId, session.user.id) }),
    listEventsFor(session.user.id),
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

      <nav aria-label="Sezioni" className="mt-4 flex flex-wrap gap-2">
        <Link href="/dashboard/availability" className="btn-secondary">Disponibilità</Link>
        <Link href="/dashboard/events" className="btn-secondary">Eventi</Link>
        <Link href="/dashboard/teams" className="btn-secondary">Team</Link>
      </nav>

      {flash && (
        <p role="status" className={`mt-6 rounded border p-3 text-sm ${flash.ok ? "border-imm-teal-dark bg-imm-teal-light/30 text-imm-blue-dark" : "border-imm-magenta-dark bg-imm-magenta-light/15 text-imm-magenta-dark"}`}>
          {flash.text}
        </p>
      )}

      {(rulesCount === 0 || events.length === 0 || !connected) && (
        <section className="card mt-6 border-imm-blue p-4">
          <h2 className="heading text-base">Per iniziare</h2>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
            <li className={connected ? "line-through opacity-60" : ""}>Collega Google Calendar: blocca gli slot occupati e crea i link Meet.</li>
            <li className={rulesCount > 0 ? "line-through opacity-60" : ""}><Link className="link" href="/dashboard/availability">Imposta i tuoi orari</Link> di disponibilità.</li>
            <li className={events.length > 0 ? "line-through opacity-60" : ""}><Link className="link" href="/dashboard/events">Crea i tuoi eventi</Link> e condividi i link.</li>
          </ol>
        </section>
      )}

      <section className="card mt-8 p-4">
        <h2 className="font-medium">Google Calendar</h2>
        {connected ? (
          <p className="mt-2 text-sm text-imm-blue-dark">
            Collegato. Gli impegni sul tuo calendario bloccano gli slot e le prenotazioni creano l&apos;evento con Meet.{" "}
            {!connected.scope?.includes("gmail.send") && (
              <strong className="text-imm-magenta-dark">Manca il permesso per inviare le email: ricollega per attivarlo. </strong>
            )}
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
            const g = guests.filter((x) => x.bookingId === (u.parentId ?? u.id));
            return (
              <li key={u.id} className="py-3 text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium capitalize">{formatWhen(u.startsAt, u.endsAt, hostTz)}</span>
                  <CancelBookingButton bookingId={u.id} attendees={g.length} />
                </div>
                <div className="text-imm-blue-dark">{u.title}{u.parentId && <span className="text-imm-blue-mid"> · come co-host</span>}</div>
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
          {events.map(({ event: e, teamSlug, teamName }) => (
            <li key={e.id}>
              <a className="link" href={`/${teamSlug ?? session.user.slug}/${e.slug}`}>/{teamSlug ?? session.user.slug}/{e.slug}</a>
              <span className="text-imm-blue-mid"> · {e.title}{teamName ? ` (team ${teamName})` : ""}{e.active ? "" : " (disattivo)"}</span>
            </li>
          ))}
          {events.length === 0 && <li className="text-imm-blue-mid">Nessun tipo di evento ancora.</li>}
        </ul>
      </section>
    </main>
  );
}
