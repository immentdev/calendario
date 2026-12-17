"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { setEventActive } from "@/lib/teams";
import {
  NotFoundError, SetupValidationError, SlugTakenError, addOverride, createStandardEvents, removeOverride,
  saveEventType, setWeeklyAvailability, type EventInputType, type Weekly,
} from "@/lib/setup";

export type ActionResult = { ok: true; id?: string } | { ok: false; error?: string; fields?: Record<string, string> };

async function userId(): Promise<string | null> {
  return (await auth())?.user?.id ?? null;
}

async function run(fn: (uid: string) => Promise<ActionResult | void>): Promise<ActionResult> {
  const uid = await userId();
  if (!uid) return { ok: false, error: "Sessione scaduta: accedi di nuovo." };
  try {
    return (await fn(uid)) ?? { ok: true };
  } catch (e) {
    if (e instanceof SetupValidationError) return { ok: false, fields: e.fields };
    if (e instanceof SlugTakenError) return { ok: false, fields: { slug: e.message } };
    if (e instanceof NotFoundError) return { ok: false, error: "Elemento non trovato." };
    console.error("setup action", e);
    return { ok: false, error: "Errore, riprova." };
  }
}

export async function saveEventAction(id: string | null, input: EventInputType) {
  return run(async (uid) => {
    const e = await saveEventType(uid, id, input);
    revalidatePath("/dashboard", "layout");
    return { ok: true, id: e.id };
  });
}

export async function createStandardEventsAction() {
  return run(async (uid) => {
    await createStandardEvents(uid);
    revalidatePath("/dashboard", "layout");
  });
}

export async function saveAvailabilityAction(input: { timezone: string; weekly: Weekly }) {
  return run(async (uid) => {
    await setWeeklyAvailability(uid, input);
    revalidatePath("/dashboard", "layout");
  });
}

export async function addOverrideAction(input: { date: string; blocked: boolean; start?: string; end?: string }) {
  return run(async (uid) => {
    await addOverride(uid, input);
    revalidatePath("/dashboard/availability");
  });
}

export async function removeOverrideAction(id: string) {
  return run(async (uid) => {
    await removeOverride(uid, id);
    revalidatePath("/dashboard/availability");
  });
}

export async function setEventActiveAction(id: string, active: boolean) {
  return run(async (uid) => {
    if (!(await setEventActive(uid, id, active))) return { ok: false, error: "Evento non trovato." };
    revalidatePath("/dashboard", "layout");
  });
}
