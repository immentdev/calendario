import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { auth } from "@/auth";
import { listEventsFor } from "@/lib/teams";
import { MODE_LABEL } from "./mode-label";
import { StandardEventsButton } from "./standard-button";

export const instant = false;
export const metadata = { title: "Eventi" };

export default async function EventsPage() {
  await connection();
  const session = await auth();
  if (!session?.user) redirect("/login");
  const events = await listEventsFor(session.user.id);

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-8">
      <Link href="/dashboard" className="link text-sm">← Dashboard</Link>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
        <h1 className="heading text-2xl">Eventi</h1>
        <div className="flex gap-2">
          <Link href="/dashboard/teams" className="btn-secondary">Team</Link>
          <Link href="/dashboard/events/new" className="btn-primary">Nuovo evento</Link>
        </div>
      </div>

      {events.length === 0 ? (
        <div className="card mt-6 p-5">
          <p className="text-sm">Non hai ancora nessun evento. Parti dai tre standard Imment (discovery call, sessione di Investor Readiness, webinar): poi li modifichi come vuoi.</p>
          <div className="mt-3"><StandardEventsButton /></div>
        </div>
      ) : (
        <ul className="card mt-6 divide-y divide-imm-neutral-mid">
          {events.map(({ event: e, teamSlug, teamName }) => (
            <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
              <div>
                <div className="font-semibold">{e.title}{!e.active && <span className="ml-2 font-normal text-imm-blue-mid">(disattivo)</span>}</div>
                <div className="text-imm-blue-mid">
                  {e.durationMin} min · {e.kind === "group" ? `gruppo, ${e.capacity} posti` : MODE_LABEL[e.mode]}
                  {teamName && <> · team {teamName}</>} ·{" "}
                  <a className="link" href={`/${teamSlug ?? session.user.slug}/${e.slug}`}>/{teamSlug ?? session.user.slug}/{e.slug}</a>
                </div>
              </div>
              <Link href={`/dashboard/events/${e.id}`} className="btn-secondary">Modifica</Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
