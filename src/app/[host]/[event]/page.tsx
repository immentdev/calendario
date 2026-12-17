import { notFound } from "next/navigation";
import { connection } from "next/server";
import { db } from "@/db";
import { resolveTarget } from "@/lib/availability/target";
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
    <main className="mx-auto w-full max-w-4xl px-4 py-8">
      <div className="card p-5 sm:p-8">
        <p className="text-sm text-imm-blue-mid">{who}</p>
        <h1 className="heading mt-1 text-2xl">{event.title}</h1>
        <p className="mt-1 text-sm text-imm-blue-mid">
          {event.durationMin} minuti{event.kind === "group" ? " · evento di gruppo" : " · videochiamata Google Meet"}
        </p>
        {HOW[event.mode] && <p className="mt-1 text-sm text-imm-blue-mid">{HOW[event.mode]}</p>}
        {event.description && <p className="mt-3 text-sm text-imm-blue-dark">{event.description}</p>}
        <BookingClient
          hostSlug={target.publicSlug}
          eventSlug={event.slug}
          hostTimezone={primary.timezone}
          group={event.kind === "group"}
          fields={event.customFields}
          mode={event.mode}
          hosts={hosts.map((h) => ({ slug: h.slug, name: h.name }))}
        />
      </div>
    </main>
  );
}
