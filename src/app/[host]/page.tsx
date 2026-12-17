import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { and, asc, eq, isNull } from "drizzle-orm";
import { db, schema } from "@/db";

export const instant = false;

const { users, teams, eventTypes } = schema;

/** Pagina profilo pubblica /{slug}: gli eventi attivi di una persona o di un team (come Calendly). */
export default async function ProfilePage({ params }: { params: Promise<{ host: string }> }) {
  await connection();
  const { host: slug } = await params;

  const user = await db.query.users.findFirst({ where: eq(users.slug, slug) });
  const team = user ? undefined : await db.query.teams.findFirst({ where: eq(teams.slug, slug) });
  const name = user?.name ?? team?.name;
  if (!name) notFound();

  const events = await db
    .select()
    .from(eventTypes)
    .where(
      user
        ? and(eq(eventTypes.ownerId, user.id), eq(eventTypes.active, true), isNull(eventTypes.teamId))
        : and(eq(eventTypes.teamId, team!.id), eq(eventTypes.active, true)),
    )
    .orderBy(asc(eventTypes.createdAt));

  return (
    <main className="cal-page mx-auto w-full max-w-3xl px-4 py-10 sm:py-16">
      <div className="text-center">
        <span aria-hidden className="mx-auto grid size-16 place-items-center rounded-full bg-imm-blue/10 text-xl font-bold text-imm-blue">
          {name.split(" ").map((w) => w[0]).slice(0, 2).join("").toUpperCase()}
        </span>
        <h1 className="mt-4 text-2xl font-bold">{name}</h1>
        <p className="mt-1 text-sm text-imm-blue-mid">Scegli un tipo di evento e prenota un orario.</p>
      </div>
      <ul className="mt-10 grid gap-4 sm:grid-cols-2">
        {events.map((e) => (
          <li key={e.id}>
            <Link href={`/${slug}/${e.slug}`} className="card block h-full border-t-4 !border-t-imm-blue p-5 hover:shadow-lg">
              <h2 className="font-bold">{e.title}</h2>
              <p className="mt-1 text-sm text-imm-blue-mid">{e.durationMin} min · {e.kind === "group" ? "evento di gruppo" : "Google Meet"}</p>
              {e.description && <p className="mt-3 line-clamp-3 text-sm">{e.description}</p>}
            </Link>
          </li>
        ))}
        {events.length === 0 && <li className="col-span-full text-center text-sm text-imm-blue-mid">Nessun evento disponibile.</li>}
      </ul>
    </main>
  );
}
