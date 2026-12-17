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
    <main className="mx-auto w-full max-w-4xl px-4 py-8">
      <div className="card p-5 sm:p-8">
        <p className="text-sm text-imm-blue-mid">{host.name}</p>
        <h1 className="heading mt-1 text-2xl">{event.title}</h1>
        <p className="mt-1 text-sm text-imm-blue-mid">
          {event.durationMin} minuti{event.kind === "group" ? " · evento di gruppo" : " · videochiamata Google Meet"}
        </p>
        {event.description && <p className="mt-3 text-sm text-imm-blue-dark">{event.description}</p>}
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
