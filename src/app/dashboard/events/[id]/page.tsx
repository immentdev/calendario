import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { auth } from "@/auth";
import { getEventForEdit, getTeamFor } from "@/lib/teams";
import { EventForm, type EventFormValues, type TeamInfo } from "./event-form";

export const instant = false;
export const metadata = { title: "Evento" };

const BLANK: EventFormValues = {
  title: "", slug: "", description: "", kind: "one_to_one", capacity: 50, durationMin: 30,
  bufferBeforeMin: 0, bufferAfterMin: 0, minNoticeHours: 4, maxDaysAhead: 60, dailyLimit: "", active: true, customFields: [],
  teamId: null, mode: "solo", rrStrategy: "balanced", hostIds: [],
};
const UUID = /^[0-9a-f-]{36}$/;

export default async function EditEventPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ team?: string }> }) {
  await connection();
  const session = await auth();
  if (!session?.user) redirect("/login");
  const { id } = await params;
  const { team: teamParam } = await searchParams;

  let initial = BLANK;
  let teamId: string | null = null;
  if (id !== "new") {
    if (!UUID.test(id)) notFound();
    const found = await getEventForEdit(session.user.id, id);
    if (!found) notFound();
    const { event: e, hostIds } = found;
    teamId = e.teamId;
    initial = {
      title: e.title, slug: e.slug, description: e.description ?? "", kind: e.kind, capacity: e.capacity, durationMin: e.durationMin,
      bufferBeforeMin: e.bufferBeforeMin, bufferAfterMin: e.bufferAfterMin, minNoticeHours: e.minNoticeMin / 60,
      maxDaysAhead: e.maxDaysAhead, dailyLimit: e.dailyLimit === null ? "" : String(e.dailyLimit), active: e.active,
      customFields: e.customFields.map((f) => ({ ...f, options: f.options?.join(", ") ?? "" })),
      teamId: e.teamId, mode: e.mode, rrStrategy: e.rrStrategy, hostIds,
    };
  } else if (teamParam && UUID.test(teamParam)) {
    teamId = teamParam;
  }

  let team: TeamInfo | null = null;
  if (teamId) {
    const data = await getTeamFor(teamId, session.user.id);
    if (!data) notFound();
    team = { id: data.team.id, name: data.team.name, slug: data.team.slug, members: data.members.map((m) => ({ userId: m.userId, name: m.name, connected: m.connected })) };
    if (id === "new") initial = { ...BLANK, teamId, mode: "round_robin", hostIds: data.members.map((m) => m.userId) };
  }

  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-8">
      <Link href={team ? `/dashboard/teams/${team.id}` : "/dashboard/events"} className="link text-sm">← {team ? team.name : "Eventi"}</Link>
      <h1 className="heading mt-2 text-2xl">{id === "new" ? "Nuovo evento" : "Modifica evento"}{team && ` del team ${team.name}`}</h1>
      <EventForm id={id === "new" ? null : id} hostSlug={team?.slug ?? session.user.slug} team={team} initial={initial} />
    </main>
  );
}
