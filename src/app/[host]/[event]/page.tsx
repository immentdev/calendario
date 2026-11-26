import { notFound } from "next/navigation";
import { connection } from "next/server";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { BookingClient } from "./booking-client";

export const instant = false;

export default async function BookingPage({ params }: { params: Promise<{ host: string; event: string }> }) {
  await connection();
  const { host: hostSlug, event: eventSlug } = await params;

  const host = await db.query.users.findFirst({ where: eq(schema.users.slug, hostSlug) });
  const event = host
    ? await db.query.eventTypes.findFirst({
        where: and(eq(schema.eventTypes.ownerId, host.id), eq(schema.eventTypes.slug, eventSlug), eq(schema.eventTypes.active, true)),
      })
    : undefined;
  if (!host || !event) notFound();

  return (
    <main className="mx-auto max-w-4xl px-4 py-8">
      <div className="rounded-lg border border-neutral-200 bg-white p-5 shadow-sm sm:p-8">
        <p className="text-sm text-neutral-500">{host.name}</p>
        <h1 className="mt-1 text-2xl font-semibold">{event.title}</h1>
        <p className="mt-1 text-sm text-neutral-600">
          {event.durationMin} minuti{event.kind === "group" ? " · evento di gruppo" : " · videochiamata Google Meet"}
        </p>
        {event.description && <p className="mt-3 text-sm text-neutral-700">{event.description}</p>}
        <BookingClient
          hostSlug={host.slug}
          eventSlug={event.slug}
          hostTimezone={host.timezone}
          group={event.kind === "group"}
          fields={event.customFields}
        />
      </div>
    </main>
  );
}
