import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { eq } from "drizzle-orm";
import { auth } from "@/auth";
import { db, schema } from "@/db";
import { listEventsFor } from "@/lib/teams";
import { MODE_LABEL } from "./mode-label";
import { EventRow } from "./event-row";
import { StandardEventsButton } from "./standard-button";

export const instant = false;
export const metadata = { title: "Tipi di evento" };

export default async function EventsPage() {
  await connection();
  const session = await auth();
  if (!session?.user) redirect("/login");
  const uid = session.user.id;
  const [events, connected, rule] = await Promise.all([
    listEventsFor(uid),
    db.query.calendarConnections.findFirst({ where: eq(schema.calendarConnections.userId, uid) }),
    db.query.availabilityRules.findFirst({ where: eq(schema.availabilityRules.userId, uid) }),
  ]);
  const base = `/${session.user.slug}`;

  return (
    <main className="w-full max-w-4xl px-4 py-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="heading text-2xl">Tipi di evento</h1>
          <p className="mt-1 text-sm text-imm-blue-mid">La tua pagina pubblica: <a className="link" href={base}>{base}</a></p>
        </div>
        <Link href="/dashboard/events/new" className="btn-primary">+ Nuovo evento</Link>
      </div>

      {(!rule || !connected) && (
        <section className="card mt-6 !border-imm-blue p-4">
          <h2 className="heading text-base">Per iniziare</h2>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
            <li className={connected ? "line-through opacity-60" : ""}><Link className="link" href="/dashboard/integrations">Collega Google Calendar</Link>: blocca gli slot occupati e crea i link Meet.</li>
            <li className={rule ? "line-through opacity-60" : ""}><Link className="link" href="/dashboard/availability">Imposta i tuoi orari</Link> di disponibilità.</li>
          </ol>
        </section>
      )}

      {events.length === 0 ? (
        <div className="card mt-6 p-5">
          <p className="text-sm">Non hai ancora nessun evento. Parti dai tre standard Imment (discovery call, sessione di Investor Readiness, webinar): poi li modifichi come vuoi.</p>
          <div className="mt-3"><StandardEventsButton /></div>
        </div>
      ) : (
        <ul className="mt-6 grid gap-4 sm:grid-cols-2">
          {events.map(({ event: e, teamSlug, teamName }) => (
            <EventRow key={e.id} id={e.id} title={e.title} active={e.active} team={teamName}
              path={`/${teamSlug ?? session.user.slug}/${e.slug}`}
              meta={`${e.durationMin} min · ${e.kind === "group" ? `gruppo, ${e.capacity} posti` : MODE_LABEL[e.mode]}`} />
          ))}
        </ul>
      )}
    </main>
  );
}
