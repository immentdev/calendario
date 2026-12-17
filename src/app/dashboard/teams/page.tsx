import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { auth } from "@/auth";
import { listTeamsFor } from "@/lib/teams";
import { CreateTeamForm } from "./create-team-form";

export const instant = false;
export const metadata = { title: "Team" };

export default async function TeamsPage() {
  await connection();
  const session = await auth();
  if (!session?.user) redirect("/login");
  const teams = await listTeamsFor(session.user.id);

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-8">
      <Link href="/dashboard" className="link text-sm">← Dashboard</Link>
      <h1 className="heading mt-2 text-2xl">Team</h1>
      <p className="mt-1 text-sm text-imm-blue-mid">
        Un team ha un indirizzo pubblico suo e più persone dietro: gli eventi del team possono assegnare chi risponde (round robin),
        coinvolgere tutti insieme (collettivo) o lasciar scegliere a chi prenota.
      </p>

      {teams.length > 0 && (
        <ul className="card mt-6 divide-y divide-imm-neutral-mid">
          {teams.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-2 p-4 text-sm">
              <div><div className="font-semibold">{t.name}</div><div className="text-imm-blue-mid">/{t.slug}</div></div>
              <Link href={`/dashboard/teams/${t.id}`} className="btn-secondary">Apri</Link>
            </li>
          ))}
        </ul>
      )}

      <section className="card mt-6 p-5">
        <h2 className="font-medium">Crea un team</h2>
        <div className="mt-3"><CreateTeamForm /></div>
      </section>
    </main>
  );
}
