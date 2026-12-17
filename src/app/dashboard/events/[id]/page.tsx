import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { and, eq } from "drizzle-orm";
import { auth } from "@/auth";
import { db, schema } from "@/db";
import { EventForm, type EventFormValues } from "./event-form";

export const instant = false;
export const metadata = { title: "Evento" };

const BLANK: EventFormValues = {
  title: "", slug: "", description: "", kind: "one_to_one", capacity: 50, durationMin: 30,
  bufferBeforeMin: 0, bufferAfterMin: 0, minNoticeHours: 4, maxDaysAhead: 60, dailyLimit: "", active: true, customFields: [],
};

export default async function EditEventPage({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const session = await auth();
  if (!session?.user) redirect("/login");
  const { id } = await params;

  let initial = BLANK;
  if (id !== "new") {
    if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
    const e = await db.query.eventTypes.findFirst({ where: and(eq(schema.eventTypes.id, id), eq(schema.eventTypes.ownerId, session.user.id)) });
    if (!e) notFound();
    initial = {
      title: e.title, slug: e.slug, description: e.description ?? "", kind: e.kind, capacity: e.capacity, durationMin: e.durationMin,
      bufferBeforeMin: e.bufferBeforeMin, bufferAfterMin: e.bufferAfterMin, minNoticeHours: e.minNoticeMin / 60,
      maxDaysAhead: e.maxDaysAhead, dailyLimit: e.dailyLimit === null ? "" : String(e.dailyLimit), active: e.active,
      customFields: e.customFields.map((f) => ({ ...f, options: f.options?.join(", ") ?? "" })),
    };
  }

  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-8">
      <Link href="/dashboard/events" className="link text-sm">← Eventi</Link>
      <h1 className="heading mt-2 text-2xl">{id === "new" ? "Nuovo evento" : "Modifica evento"}</h1>
      <EventForm id={id === "new" ? null : id} hostSlug={session.user.slug} initial={initial} />
    </main>
  );
}
