import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { auth } from "@/auth";
import { getTeamFor } from "@/lib/teams";
import { MODE_LABEL } from "../../events/mode-label";
import { Members } from "./members";

export const instant = false;
export const metadata = { title: "Team" };

export default async function TeamPage({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const session = await auth();
  if (!session?.user) redirect("/login");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const data = await getTeamFor(id, session.user.id);
  if (!data) notFound();
  const { team, members, events } = data;

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-8">
      <Link href="/dashboard/teams" className="link text-sm">← Team</Link>
      <h1 className="heading mt-2 text-2xl">{team.name}</h1>
      <p className="text-sm text-imm-blue-mid">Indirizzo pubblico: /{team.slug}</p>

      <section className="mt-6">
        <h2 className="mb-3 font-medium">Persone</h2>
        <Members teamId={team.id} me={session.user.id} members={members} />
        <p className="mt-2 text-xs text-imm-blue-mid">
          Chi aggiungi deve aver fatto almeno un accesso all&apos;app con il suo account Google Imment. Ogni persona collega il proprio calendario da /dashboard.
          Tutte le persone del team possono modificare persone ed eventi del team.
        </p>
      </section>

      <section className="mt-8">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-medium">Eventi del team</h2>
          <Link href={`/dashboard/events/new?team=${team.id}`} className="btn-primary">Nuovo evento del team</Link>
        </div>
        {events.length === 0 ? (
          <p className="card p-4 text-sm text-imm-blue-mid">Nessun evento ancora. Crea il primo: per esempio una discovery call in round robin.</p>
        ) : (
          <ul className="card divide-y divide-imm-neutral-mid">
            {events.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
                <div>
                  <div className="font-semibold">{e.title}{!e.active && <span className="ml-2 font-normal text-imm-blue-mid">(disattivo)</span>}</div>
                  <div className="text-imm-blue-mid">
                    {e.durationMin} min · {MODE_LABEL[e.mode]} · <a className="link" href={`/${team.slug}/${e.slug}`}>/{team.slug}/{e.slug}</a>
                  </div>
                </div>
                <Link href={`/dashboard/events/${e.id}`} className="btn-secondary">Modifica</Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
