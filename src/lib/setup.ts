import { and, asc, eq, inArray } from "drizzle-orm";
import { DateTime } from "luxon";
import { z } from "zod";
import { db as defaultDb, schema, type Db } from "@/db";
import { pgCode } from "@/lib/booking";
import { slugify } from "@/lib/slug";
import { STANDARD_EVENTS } from "@/lib/templates";

const { eventTypes, availabilityRules, availabilityOverrides, users, teamMembers, eventTypeHosts } = schema;

export class SetupValidationError extends Error {
  constructor(public fields: Record<string, string>) {
    super("Dati non validi");
  }
}
export class SlugTakenError extends Error {}
export class NotFoundError extends Error {}

// ---------- ore del giorno <-> minuti ----------

export function toMinutes(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  const min = Number(m[1]) * 60 + Number(m[2]);
  return Number(m[2]) < 60 && min <= 1440 ? min : null;
}
export const toHHMM = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

// ---------- tipi di evento ----------

const FieldInput = z.object({
  key: z.string().max(40).optional().default(""),
  label: z.string().trim().min(1, "Scrivi la domanda").max(120),
  type: z.enum(["text", "textarea", "select", "checkbox"]),
  required: z.boolean().default(false),
  options: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
});

export const EventInput = z.object({
  title: z.string().trim().min(1, "Inserisci il titolo").max(120),
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/, "Da 3 a 40 caratteri: lettere minuscole, numeri e trattini"),
  description: z.string().trim().max(1000).nullish().transform((v) => v || null),
  kind: z.enum(["one_to_one", "group"]),
  capacity: z.coerce.number().int().min(1, "Almeno 1 posto").max(500),
  durationMin: z.coerce.number().int().min(5, "Minimo 5 minuti").max(480, "Massimo 8 ore"),
  bufferBeforeMin: z.coerce.number().int().min(0).max(120),
  bufferAfterMin: z.coerce.number().int().min(0).max(120),
  minNoticeHours: z.coerce.number().min(0).max(24 * 60),
  maxDaysAhead: z.coerce.number().int().min(1, "Almeno 1 giorno").max(365),
  dailyLimit: z.coerce.number().int().min(1).max(50).nullish(),
  active: z.boolean().default(true),
  customFields: z.array(FieldInput).max(12, "Massimo 12 domande").default([]),
  /** Eventi di team: a quale team appartiene, come si assegna chi risponde e chi partecipa. */
  teamId: z.string().uuid().nullish(),
  mode: z.enum(["solo", "round_robin", "collective", "host_choice"]).default("solo"),
  rrStrategy: z.enum(["balanced", "priority"]).default("balanced"),
  hostIds: z.array(z.string().uuid()).max(50).default([]),
});
export type EventInputType = z.input<typeof EventInput>;

function normalizeFields(fields: z.output<typeof FieldInput>[]): { fields: schema.CustomField[]; errors: Record<string, string> } {
  const used = new Set<string>();
  const errors: Record<string, string> = {};
  const out = fields.map((f, i) => {
    let key = /^[a-z0-9_]{1,40}$/.test(f.key) ? f.key : slugify(f.label).replace(/-/g, "_");
    const base = key;
    for (let n = 2; used.has(key); n++) key = `${base}_${n}`;
    used.add(key);
    if (f.type === "select" && !(f.options && f.options.length)) errors[`customFields.${i}`] = "Aggiungi almeno una scelta";
    return {
      key, label: f.label, type: f.type, required: f.required,
      ...(f.type === "select" ? { options: f.options } : {}),
    } as schema.CustomField;
  });
  return { fields: out, errors };
}

export async function saveEventType(userId: string, id: string | null, raw: EventInputType, db: Db = defaultDb) {
  const parsed = EventInput.safeParse(raw);
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const i of parsed.error.issues) fields[i.path.join(".") || "form"] ??= i.message;
    throw new SetupValidationError(fields);
  }
  const v = parsed.data;
  const { fields: customFields, errors } = normalizeFields(v.customFields);
  if (Object.keys(errors).length) throw new SetupValidationError(errors);

  // L'evento è personale o di un team. Il team non si cambia dopo la creazione.
  let existing: typeof eventTypes.$inferSelect | undefined;
  if (id) {
    existing = await db.query.eventTypes.findFirst({ where: eq(eventTypes.id, id) });
    if (!existing) throw new NotFoundError("Evento non trovato");
  }
  const teamId = existing ? existing.teamId : (v.teamId ?? null);
  if (teamId) {
    const member = await db.query.teamMembers.findFirst({ where: and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId)) });
    if (!member) throw new NotFoundError("Team non trovato");
  } else if (existing && existing.ownerId !== userId) {
    throw new NotFoundError("Evento non trovato");
  }

  const mode = teamId ? v.mode : "solo";
  if (teamId && mode === "solo") throw new SetupValidationError({ mode: "Scegli come assegnare le prenotazioni" });
  if (teamId && v.kind === "group") throw new SetupValidationError({ kind: "Gli eventi di gruppo (webinar) sono solo personali" });

  let hostIds: string[] = [];
  if (teamId) {
    hostIds = [...new Set(v.hostIds)];
    const members = hostIds.length
      ? await db.select({ id: teamMembers.userId }).from(teamMembers).where(and(eq(teamMembers.teamId, teamId), inArray(teamMembers.userId, hostIds)))
      : [];
    if (members.length !== hostIds.length) throw new SetupValidationError({ hostIds: "Puoi scegliere solo persone del team" });
    const min = mode === "collective" ? 2 : 1;
    if (hostIds.length < min) {
      throw new SetupValidationError({ hostIds: mode === "collective" ? "Un evento collettivo ha bisogno di almeno due persone" : "Scegli almeno una persona" });
    }
  }

  const values = {
    slug: v.slug, title: v.title, description: v.description, kind: v.kind,
    capacity: v.kind === "group" ? v.capacity : 1,
    durationMin: v.durationMin, bufferBeforeMin: v.bufferBeforeMin, bufferAfterMin: v.bufferAfterMin,
    minNoticeMin: Math.round(v.minNoticeHours * 60), maxDaysAhead: v.maxDaysAhead,
    dailyLimit: v.dailyLimit ?? null, active: v.active, customFields,
    mode, rrStrategy: v.rrStrategy,
  };
  try {
    return await db.transaction(async (tx) => {
      const [row] = existing
        ? await tx.update(eventTypes).set(values).where(eq(eventTypes.id, existing.id)).returning()
        : await tx.insert(eventTypes).values({ ownerId: userId, teamId, ...values }).returning();
      if (teamId) {
        await tx.delete(eventTypeHosts).where(eq(eventTypeHosts.eventTypeId, row.id));
        await tx.insert(eventTypeHosts).values(hostIds.map((h) => ({ eventTypeId: row.id, userId: h })));
      }
      return row;
    });
  } catch (e) {
    if (pgCode(e) === "23505") throw new SlugTakenError(teamId ? "Il team ha già un evento con questo indirizzo" : "Hai già un evento con questo indirizzo");
    throw e;
  }
}

export async function createStandardEvents(ownerId: string, db: Db = defaultDb) {
  const rows = await db
    .insert(eventTypes)
    .values(STANDARD_EVENTS.map((e) => ({ ownerId, ...e })))
    .onConflictDoNothing()
    .returning({ id: eventTypes.id });
  return rows.length;
}

// ---------- disponibilità settimanale ----------

export type Window = { start: string; end: string };
/** Indice 0 = domenica … 6 = sabato. Lista vuota = giorno non disponibile. */
export type Weekly = Window[][];

export async function setWeeklyAvailability(userId: string, input: { timezone: string; weekly: Weekly }, db: Db = defaultDb) {
  const errors: Record<string, string> = {};
  if (!DateTime.local().setZone(input.timezone).isValid) errors.timezone = "Fuso orario non valido";
  if (!Array.isArray(input.weekly) || input.weekly.length !== 7) throw new SetupValidationError({ form: "Dati non validi" });

  const rows: { userId: string; weekday: number; startMinute: number; endMinute: number }[] = [];
  input.weekly.forEach((windows, weekday) => {
    const parsed = windows.map((w) => ({ s: toMinutes(w.start), e: toMinutes(w.end) }));
    if (parsed.some((p) => p.s === null || p.e === null)) return void (errors[`day.${weekday}`] = "Orario non valido");
    if (parsed.some((p) => p.e! <= p.s!)) return void (errors[`day.${weekday}`] = "La fine deve essere dopo l'inizio");
    const sorted = [...parsed].sort((a, b) => a.s! - b.s!);
    if (sorted.some((p, i) => i > 0 && p.s! < sorted[i - 1].e!)) return void (errors[`day.${weekday}`] = "Le fasce si sovrappongono");
    for (const p of sorted) rows.push({ userId, weekday, startMinute: p.s!, endMinute: p.e! });
  });
  if (Object.keys(errors).length) throw new SetupValidationError(errors);

  await db.transaction(async (tx) => {
    await tx.delete(availabilityRules).where(eq(availabilityRules.userId, userId));
    if (rows.length) await tx.insert(availabilityRules).values(rows);
    await tx.update(users).set({ timezone: input.timezone }).where(eq(users.id, userId));
  });
}

export async function getWeekly(userId: string, db: Db = defaultDb): Promise<Weekly> {
  const rows = await db.select().from(availabilityRules).where(eq(availabilityRules.userId, userId)).orderBy(asc(availabilityRules.startMinute));
  const weekly: Weekly = Array.from({ length: 7 }, () => []);
  for (const r of rows) weekly[r.weekday].push({ start: toHHMM(r.startMinute), end: toHHMM(r.endMinute) });
  return weekly;
}

// ---------- eccezioni per data ----------

export async function addOverride(
  userId: string,
  input: { date: string; blocked: boolean; start?: string; end?: string },
  db: Db = defaultDb,
) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date) || !DateTime.fromISO(input.date).isValid) throw new SetupValidationError({ date: "Data non valida" });
  let startMinute: number | null = null;
  let endMinute: number | null = null;
  if (!input.blocked) {
    startMinute = toMinutes(input.start ?? "");
    endMinute = toMinutes(input.end ?? "");
    if (startMinute === null || endMinute === null || endMinute <= startMinute) throw new SetupValidationError({ time: "Orario non valido" });
  }
  await db.transaction(async (tx) => {
    // Una sola eccezione per data: la nuova sostituisce la precedente.
    await tx.delete(availabilityOverrides).where(and(eq(availabilityOverrides.userId, userId), eq(availabilityOverrides.date, input.date)));
    await tx.insert(availabilityOverrides).values({ userId, date: input.date, startMinute, endMinute });
  });
}

export async function removeOverride(userId: string, id: string, db: Db = defaultDb) {
  await db.delete(availabilityOverrides).where(and(eq(availabilityOverrides.id, id), eq(availabilityOverrides.userId, userId)));
}
