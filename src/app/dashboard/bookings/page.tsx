import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { and, asc, desc, eq, gt, inArray, lte } from "drizzle-orm";
import { auth } from "@/auth";
import { db, schema } from "@/db";
import { formatWhen } from "@/lib/emails";
import { CancelBookingButton } from "../cancel-button";

export const instant = false;
export const metadata = { title: "Appuntamenti" };

const TABS = { upcoming: "Prossimi", past: "Passati", cancelled: "Annullati" } as const;
type Tab = keyof typeof TABS;

export default async function BookingsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  await connection();
  const session = await auth();
  if (!session?.user) redirect("/login");
  const { tab: t } = await searchParams;
  const tab: Tab = t && t in TABS ? (t as Tab) : "upcoming";
  const { bookings, eventTypes, attendees, users } = schema;
  const now = new Date();

  const where =
    tab === "upcoming" ? and(eq(bookings.status, "confirmed"), gt(bookings.startsAt, now))
    : tab === "past" ? and(eq(bookings.status, "confirmed"), lte(bookings.startsAt, now))
    : eq(bookings.status, "cancelled");

  const rows = await db
    .select({ id: bookings.id, parentId: bookings.parentBookingId, startsAt: bookings.startsAt, endsAt: bookings.endsAt, meetUrl: bookings.meetUrl, title: eventTypes.title })
    .from(bookings)
    .innerJoin(eventTypes, eq(eventTypes.id, bookings.eventTypeId))
    .where(and(eq(bookings.hostId, session.user.id), where))
    .orderBy(tab === "upcoming" ? asc(bookings.startsAt) : desc(bookings.startsAt))
    .limit(100);
  const guests = rows.length
    ? await db.select().from(attendees).where(inArray(attendees.bookingId, rows.map((r) => r.parentId ?? r.id)))
    : [];
  const hostTz = (await db.query.users.findFirst({ where: eq(users.id, session.user.id) }))?.timezone ?? "Europe/Rome";

  return (
    <main className="w-full max-w-4xl px-4 py-8">
      <h1 className="heading text-2xl">Appuntamenti</h1>
      <div role="tablist" className="mt-4 flex gap-6 border-b border-imm-neutral-mid">
        {(Object.keys(TABS) as Tab[]).map((k) => (
          <Link key={k} href={`/dashboard/bookings?tab=${k}`} role="tab" aria-selected={tab === k}
            className={`-mb-px border-b-2 pb-2 text-sm font-semibold ${tab === k ? "border-imm-blue text-imm-blue" : "border-transparent text-imm-blue-mid hover:text-imm-blue-dark"}`}>
            {TABS[k]}
          </Link>
        ))}
      </div>

      {rows.length === 0 && <p className="card mt-6 p-6 text-center text-sm text-imm-blue-mid">Nessun appuntamento {TABS[tab].toLowerCase()}.</p>}
      <ul className="mt-4 space-y-3">
        {rows.map((u) => {
          const g = guests.filter((x) => x.bookingId === (u.parentId ?? u.id) && (tab === "cancelled" || x.status === "confirmed"));
          return (
            <li key={u.id} className="card p-4 text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-bold first-letter:uppercase">{formatWhen(u.startsAt, u.endsAt, hostTz)}</span>
                {tab === "upcoming" && <CancelBookingButton bookingId={u.id} attendees={g.length} />}
              </div>
              <div>{u.title}{u.parentId && <span className="text-imm-blue-mid"> · come co-host</span>}</div>
              <ul className="mt-1 text-imm-blue-mid">
                {g.map((a) => {
                  const answers = Object.values(a.answers).filter((v) => v !== "" && v !== false).map((v) => (v === true ? "sì" : v));
                  return <li key={a.id}>{a.name} · {a.email}{answers.length > 0 && <span> — {answers.join(" · ")}</span>}</li>;
                })}
              </ul>
              {u.meetUrl && tab === "upcoming" && <a className="link" href={u.meetUrl}>Link Meet</a>}
            </li>
          );
        })}
      </ul>
    </main>
  );
}
