import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { and, asc, eq, gte } from "drizzle-orm";
import { auth } from "@/auth";
import { db, schema } from "@/db";
import { getWeekly, toHHMM } from "@/lib/setup";
import { AvailabilityForm } from "./availability-form";
import { Overrides } from "./overrides";

export const instant = false;
export const metadata = { title: "Disponibilità" };

export default async function AvailabilityPage() {
  await connection();
  const session = await auth();
  if (!session?.user) redirect("/login");
  const uid = session.user.id;

  const [weekly, user, overrides] = await Promise.all([
    getWeekly(uid),
    db.query.users.findFirst({ where: eq(schema.users.id, uid) }),
    db.select().from(schema.availabilityOverrides)
      .where(and(eq(schema.availabilityOverrides.userId, uid), gte(schema.availabilityOverrides.date, new Date().toISOString().slice(0, 10))))
      .orderBy(asc(schema.availabilityOverrides.date)),
  ]);
  const timezones = Intl.supportedValuesOf("timeZone");

  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-8">
      <Link href="/dashboard" className="link text-sm">← Dashboard</Link>
      <h1 className="heading mt-2 text-2xl">La tua disponibilità</h1>
      <p className="mt-1 text-sm text-imm-blue-mid">Gli orari in cui le persone possono prenotare. Gli impegni sul tuo Google Calendar li bloccano in automatico.</p>
      <AvailabilityForm initialWeekly={weekly} initialTimezone={user?.timezone ?? "Europe/Rome"} timezones={timezones} />
      <Overrides
        items={overrides.map((o) => ({
          id: o.id, date: o.date,
          label: o.startMinute === null || o.endMinute === null ? "Non disponibile" : `${toHHMM(o.startMinute)}–${toHHMM(o.endMinute)}`,
        }))}
      />
    </main>
  );
}
