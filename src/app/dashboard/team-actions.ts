"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { TeamError, addMemberByEmail, createTeam, removeMember, setMemberPriority } from "@/lib/teams";

export type TeamActionResult = { ok: true; id?: string } | { ok: false; error: string };

async function run(fn: (uid: string) => Promise<TeamActionResult | void>): Promise<TeamActionResult> {
  const uid = (await auth())?.user?.id;
  if (!uid) return { ok: false, error: "Sessione scaduta: accedi di nuovo." };
  try {
    const r = (await fn(uid)) ?? { ok: true as const };
    revalidatePath("/dashboard", "layout");
    return r;
  } catch (e) {
    if (e instanceof TeamError) return { ok: false, error: e.message };
    console.error("team action", e);
    return { ok: false, error: "Errore, riprova." };
  }
}

export async function createTeamAction(name: string) {
  return run(async (uid) => ({ ok: true, id: (await createTeam(uid, name)).id }));
}
export async function addMemberAction(teamId: string, email: string) {
  return run(async (uid) => void (await addMemberByEmail(teamId, uid, email)));
}
export async function removeMemberAction(teamId: string, userId: string) {
  return run((uid) => removeMember(teamId, uid, userId));
}
export async function setPriorityAction(teamId: string, userId: string, priority: number) {
  return run((uid) => setMemberPriority(teamId, uid, userId, priority));
}
