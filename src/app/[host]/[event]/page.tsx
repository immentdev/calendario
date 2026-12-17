import { notFound } from "next/navigation";
import { connection } from "next/server";
import { db } from "@/db";
import { resolveTarget } from "@/lib/availability/target";
import { EventInfo } from "@/components/event-info";
import { BookingClient } from "./booking-client";

export const instant = false;

const HOW: Record<string, string> = {
  solo: "",
  round_robin: "Ti assegniamo la persona del team libera in quell'orario.",
  collective: "",
  host_choice: "Scegli con chi parlare.",
};

export default async function BookingPage({ params }: { params: Promise<{ host: string; event: string }> }) {
  await connection();
  const { host: slug, event: eventSlug } = await params;

  const target = await resolveTarget(db, slug, eventSlug);
  if (!target) notFound();
  const { event, team, hosts, primary } = target;
  const names = hosts.map((h) => h.name);
  const who = team ? (event.mode === "collective" ? `Con ${names.slice(0, -1).join(", ")} e ${names.at(-1)}` : team.name) : primary.name;

  return (
    <BookingClient
      hostSlug={target.publicSlug}
      eventSlug={event.slug}
      hostTimezone={primary.timezone}
      group={event.kind === "group"}
      fields={event.customFields}
      mode={event.mode}
      hosts={hosts.map((h) => ({ slug: h.slug, name: h.name }))}
      info={<EventInfo who={who} title={event.title} durationMin={event.durationMin} group={event.kind === "group"} description={event.description} note={HOW[event.mode]} people={team ? names : undefined} />}
    />
  );
}
