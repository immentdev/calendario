import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import * as schema from "@/db/schema";
import type { Db } from "@/db";
import { loadSlots } from "@/lib/availability/load";
import {
  NotFoundError, SetupValidationError, SlugTakenError, addOverride, createStandardEvents, getWeekly,
  removeOverride, saveEventType, setWeeklyAvailability, toHHMM, toMinutes, type EventInputType, type Weekly,
} from "@/lib/setup";

let db: Db;
let me: string;
let other: string;

const ev = (o: Partial<EventInputType> = {}): EventInputType => ({
  title: "Call", slug: "call", kind: "one_to_one", capacity: 1, durationMin: 30,
  bufferBeforeMin: 0, bufferAfterMin: 0, minNoticeHours: 4, maxDaysAhead: 60, active: true, customFields: [], ...o,
});
const empty = (): Weekly => Array.from({ length: 7 }, () => []);

beforeEach(async () => {
  db = drizzle(new PGlite({ extensions: { btree_gist } }), { schema }) as unknown as Db;
  await migrate(db as never, { migrationsFolder: "./drizzle" });
  [{ id: me }, { id: other }] = await db.insert(schema.users).values([
    { email: "a@imment.it", name: "A", slug: "a" }, { email: "b@imment.it", name: "B", slug: "b" },
  ]).returning();
});
afterEach(async () => { await (db as unknown as { $client: PGlite }).$client.close(); });

const fieldsOf = (e: unknown): Record<string, string> => (e as SetupValidationError).fields;
const fail = async (p: Promise<unknown>) => p.then(() => null, (e) => e);

describe("conversione orari", () => {
  it("HH:MM <-> minuti, con 24:00", () => {
    expect(toMinutes("09:30")).toBe(570);
    expect(toMinutes("24:00")).toBe(1440);
    expect(toMinutes("24:01")).toBeNull();
    expect(toMinutes("9:75")).toBeNull();
    expect(toMinutes("abc")).toBeNull();
    expect(toHHMM(570)).toBe("09:30");
    expect(toHHMM(1440)).toBe("24:00");
  });
});

describe("tipi di evento", () => {
  it("crea con valori coerenti (ore -> minuti, 1:1 forza 1 posto)", async () => {
    const e = await saveEventType(me, null, ev({ capacity: 30, minNoticeHours: 1.5 }), db);
    expect(e.capacity).toBe(1);
    expect(e.minNoticeMin).toBe(90);
    const g = await saveEventType(me, null, ev({ slug: "web", kind: "group", capacity: 30 }), db);
    expect(g.capacity).toBe(30);
  });

  it("slug già usato -> errore; lo stesso slug su un altro host va bene", async () => {
    await saveEventType(me, null, ev(), db);
    expect(await fail(saveEventType(me, null, ev(), db))).toBeInstanceOf(SlugTakenError);
    await expect(saveEventType(other, null, ev(), db)).resolves.toBeTruthy();
  });

  it("modifica solo i propri eventi", async () => {
    const e = await saveEventType(me, null, ev(), db);
    const upd = await saveEventType(me, e.id, ev({ title: "Nuovo titolo" }), db);
    expect(upd.title).toBe("Nuovo titolo");
    expect(await fail(saveEventType(other, e.id, ev({ title: "Rubato" }), db))).toBeInstanceOf(NotFoundError);
    const [row] = await db.select().from(schema.eventTypes).where(eq(schema.eventTypes.id, e.id));
    expect(row.title).toBe("Nuovo titolo");
  });

  it("validazione: slug, durata, titolo", async () => {
    const f = fieldsOf(await fail(saveEventType(me, null, ev({ slug: "Ciao Mondo!", durationMin: 1, title: " " }), db)));
    expect(Object.keys(f).sort()).toEqual(["durationMin", "slug", "title"]);
  });

  it("domande: chiavi generate dall'etichetta e rese uniche, select richiede scelte", async () => {
    const e = await saveEventType(me, null, ev({
      customFields: [
        { label: "Nome della startup", type: "text", required: true },
        { label: "Nome della startup", type: "text", required: false },
        { label: "Stadio", type: "select", required: true, options: ["Idea", "MVP"] },
        { label: "Deck", type: "checkbox", required: false, options: ["ignorato"] },
      ],
    }), db);
    expect(e.customFields.map((f) => f.key)).toEqual(["nome_della_startup", "nome_della_startup_2", "stadio", "deck"]);
    expect(e.customFields[3]).not.toHaveProperty("options");
    const f = fieldsOf(await fail(saveEventType(me, null, ev({ slug: "x2x", customFields: [{ label: "Scelta", type: "select", required: false, options: [] }] }), db)));
    expect(f["customFields.0"]).toBeTruthy();
  });

  it("modificando una domanda esistente la chiave resta stabile", async () => {
    const e = await saveEventType(me, null, ev({ customFields: [{ label: "Startup", type: "text", required: true }] }), db);
    const again = await saveEventType(me, e.id, ev({ customFields: [{ key: e.customFields[0].key, label: "Nome startup", type: "text", required: true }] }), db);
    expect(again.customFields[0].key).toBe("startup");
  });

  it("eventi standard: creati una volta sola", async () => {
    expect(await createStandardEvents(me, db)).toBe(3);
    expect(await createStandardEvents(me, db)).toBe(0);
    expect(await db.select().from(schema.eventTypes).where(eq(schema.eventTypes.ownerId, me))).toHaveLength(3);
  });
});

describe("disponibilità settimanale", () => {
  it("salva e rilegge le fasce, e aggiorna il fuso", async () => {
    const w = empty();
    w[2] = [{ start: "09:00", end: "13:00" }, { start: "14:00", end: "18:00" }];
    w[6] = [{ start: "10:00", end: "24:00" }];
    await setWeeklyAvailability(me, { timezone: "America/New_York", weekly: w }, db);
    expect(await getWeekly(me, db)).toEqual(w);
    const [u] = await db.select().from(schema.users).where(eq(schema.users.id, me));
    expect(u.timezone).toBe("America/New_York");
  });

  it("salvare di nuovo sostituisce tutto", async () => {
    const w = empty(); w[1] = [{ start: "09:00", end: "12:00" }];
    await setWeeklyAvailability(me, { timezone: "Europe/Rome", weekly: w }, db);
    const w2 = empty(); w2[3] = [{ start: "10:00", end: "11:00" }];
    await setWeeklyAvailability(me, { timezone: "Europe/Rome", weekly: w2 }, db);
    expect(await getWeekly(me, db)).toEqual(w2);
  });

  it("non tocca le regole di altri host", async () => {
    const w = empty(); w[1] = [{ start: "09:00", end: "12:00" }];
    await setWeeklyAvailability(other, { timezone: "Europe/Rome", weekly: w }, db);
    await setWeeklyAvailability(me, { timezone: "Europe/Rome", weekly: empty() }, db);
    expect(await getWeekly(other, db)).toEqual(w);
  });

  it("rifiuta fasce sovrapposte, invertite, orari e fusi non validi", async () => {
    const bad = (windows: Weekly[number], tz = "Europe/Rome") => { const w = empty(); w[1] = windows; return fail(setWeeklyAvailability(me, { timezone: tz, weekly: w }, db)); };
    expect(fieldsOf(await bad([{ start: "09:00", end: "12:00" }, { start: "11:00", end: "13:00" }]))["day.1"]).toMatch(/sovrappon/);
    expect(fieldsOf(await bad([{ start: "12:00", end: "09:00" }]))["day.1"]).toMatch(/dopo/);
    expect(fieldsOf(await bad([{ start: "9am", end: "12:00" }]))["day.1"]).toMatch(/non valido/);
    expect(fieldsOf(await bad([], "Mars/Olympus")).timezone).toBeTruthy();
    expect(await getWeekly(me, db)).toEqual(empty()); // niente salvato a metà
  });

  it("fasce adiacenti sono valide", async () => {
    const w = empty(); w[1] = [{ start: "09:00", end: "12:00" }, { start: "12:00", end: "13:00" }];
    await expect(setWeeklyAvailability(me, { timezone: "Europe/Rome", weekly: w }, db)).resolves.toBeUndefined();
  });
});

describe("eccezioni per data", () => {
  it("una per data: la nuova sostituisce la vecchia; si rimuove solo la propria", async () => {
    await addOverride(me, { date: "2026-12-08", blocked: true }, db);
    await addOverride(me, { date: "2026-12-08", blocked: false, start: "10:00", end: "12:00" }, db);
    const rows = await db.select().from(schema.availabilityOverrides).where(eq(schema.availabilityOverrides.userId, me));
    expect(rows).toHaveLength(1);
    expect([rows[0].startMinute, rows[0].endMinute]).toEqual([600, 720]);
    await removeOverride(other, rows[0].id, db);
    expect(await db.select().from(schema.availabilityOverrides)).toHaveLength(1);
    await removeOverride(me, rows[0].id, db);
    expect(await db.select().from(schema.availabilityOverrides)).toHaveLength(0);
  });

  it("valida data e orari", async () => {
    expect(await fail(addOverride(me, { date: "8/12/2026", blocked: true }, db))).toBeInstanceOf(SetupValidationError);
    expect(await fail(addOverride(me, { date: "2026-12-08", blocked: false, start: "12:00", end: "10:00" }, db))).toBeInstanceOf(SetupValidationError);
  });
});

describe("dall'inizio alla pagina pubblica, senza seed", () => {
  it("un utente nuovo configura orari ed evento e ottiene slot prenotabili", async () => {
    const w = empty(); w[2] = [{ start: "09:00", end: "11:00" }];
    await setWeeklyAvailability(me, { timezone: "Europe/Rome", weekly: w }, db);
    await saveEventType(me, null, ev({ slug: "primo", minNoticeHours: 0 }), db);
    const r = await loadSlots("a", "primo", { from: "2026-12-01", to: "2026-12-01" }, { db, now: new Date("2026-11-01T00:00:00Z") });
    expect(r.slots).toHaveLength(4); // 9-11 a blocchi da 30'
  });
});
