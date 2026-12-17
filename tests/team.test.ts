import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { and, eq } from "drizzle-orm";
import * as schema from "@/db/schema";
import type { Db } from "@/db";
import { SlotUnavailableError, createBooking, getBookingByToken, type GoogleClient } from "@/lib/booking";
import { loadSlots, NotFoundError } from "@/lib/availability/load";
import { cancelByToken, rescheduleByToken, cancelBookingByHost } from "@/lib/manage";
import { SetupValidationError, saveEventType } from "@/lib/setup";
import { TeamError, addMemberByEmail, createTeam, listEventsFor, removeMember } from "@/lib/teams";

const now = new Date("2026-11-01T00:00:00Z");
const day = { from: "2026-12-01", to: "2026-12-01" }; // martedì 9-13 Roma = 08:00-12:00Z
const T = (hhmm: string) => new Date(`2026-12-01T${hhmm}:00Z`);
const iso = (hhmm: string) => T(hhmm).toISOString();

let db: Db;
let google: GoogleClient;
const mailer = vi.fn();
const busyByToken: Record<string, { start: Date; end: Date }[]> = {};
const getGoogleBusy = vi.fn(async (a: { refreshToken: string }) => busyByToken[a.refreshToken] ?? []);
const deps = () => ({ db, now, google, mailer, getGoogleBusy });

let A: typeof schema.users.$inferSelect;
let B: typeof schema.users.$inferSelect;

const baseEvent = { durationMin: 30, minNoticeMin: 0, maxDaysAhead: 365 };

const starts = async (event: string, pickHost?: string) =>
  (await loadSlots("imment", event, day, { ...deps(), pickHost })).slots.map((s) => s.start);
const book = (event: string, start: string, email = "mario@example.com", extra: object = {}) =>
  createBooking({ hostSlug: "imment", eventSlug: event, start: T(start), name: "Mario", email, answers: {}, ...extra }, deps());
const hostOf = async (bookingId: string) => (await db.query.bookings.findFirst({ where: eq(schema.bookings.id, bookingId) }))!.hostId;

beforeEach(async () => {
  db = drizzle(new PGlite({ extensions: { btree_gist } }), { schema }) as unknown as Db;
  await migrate(db as never, { migrationsFolder: "./drizzle" });
  for (const k of Object.keys(busyByToken)) delete busyByToken[k];

  [A] = await db.insert(schema.users).values({ email: "a@imment.it", name: "Anna", slug: "anna" }).returning();
  [B] = await db.insert(schema.users).values({ email: "b@imment.it", name: "Bruno", slug: "bruno" }).returning();
  for (const u of [A, B]) {
    await db.insert(schema.availabilityRules).values({ userId: u.id, weekday: 2, startMinute: 9 * 60, endMinute: 13 * 60 });
    await db.insert(schema.calendarConnections).values({ userId: u.id, refreshToken: u === A ? "tokA" : "tokB" });
  }
  const team = await createTeam(A.id, "Imment", db);
  expect(team.slug).toBe("imment");
  await addMemberByEmail(team.id, A.id, "b@imment.it", db); // priorità: Anna 0, Bruno 1

  const mk = async (slug: string, mode: "round_robin" | "collective" | "host_choice", rrStrategy: "balanced" | "priority" = "balanced") => {
    const [e] = await db.insert(schema.eventTypes).values({ ownerId: A.id, teamId: team.id, slug, title: slug, mode, rrStrategy, ...baseEvent }).returning();
    await db.insert(schema.eventTypeHosts).values([{ eventTypeId: e.id, userId: A.id }, { eventTypeId: e.id, userId: B.id }]);
    return e;
  };
  await mk("rr", "round_robin", "balanced");
  await mk("rrp", "round_robin", "priority");
  await mk("col", "collective");
  await mk("pick", "host_choice");

  google = {
    createEvent: vi.fn().mockResolvedValue({ eventId: "ev1", meetUrl: "https://meet.google.com/abc" }),
    setGuests: vi.fn().mockResolvedValue(undefined),
    deleteEvent: vi.fn().mockResolvedValue(undefined),
  };
  mailer.mockReset().mockResolvedValue(undefined);
  getGoogleBusy.mockClear();
});
afterEach(async () => { await (db as unknown as { $client: PGlite }).$client.close(); });

describe("round robin: slot", () => {
  it("offre uno slot se è libero per almeno uno degli host", async () => {
    busyByToken.tokA = [{ start: T("08:00"), end: T("09:00") }];
    const s = await starts("rr");
    expect(s).toContain(iso("08:00")); // Bruno è libero
    expect(s).toContain(iso("09:00"));
    busyByToken.tokB = [{ start: T("08:00"), end: T("08:30") }];
    expect(await starts("rr")).not.toContain(iso("08:00")); // nessuno dei due
    expect(await starts("rr")).toContain(iso("08:30"));
  });

  it("non espone gli id interni degli host e mostra il team come host", async () => {
    const r = await loadSlots("imment", "rr", day, deps());
    expect(r.host).toMatchObject({ name: "Imment", slug: "imment" });
    expect(r.hosts.map((h) => h.name)).toEqual(["Anna", "Bruno"]);
    expect(r.event.mode).toBe("round_robin");
  });

  it("un host senza calendario collegato viene escluso dagli slot", async () => {
    await db.delete(schema.calendarConnections).where(eq(schema.calendarConnections.userId, B.id));
    busyByToken.tokA = [{ start: T("08:00"), end: T("08:30") }];
    expect(await starts("rr")).not.toContain(iso("08:00"));
  });
});

describe("round robin: assegnazione", () => {
  it("priorità: il primo host libero, poi il secondo, poi nessuno", async () => {
    const r1 = await book("rrp", "08:00", "a@example.com");
    const r2 = await book("rrp", "08:00", "b@example.com");
    expect(await hostOf(r1.bookingId)).toBe(A.id);
    expect(await hostOf(r2.bookingId)).toBe(B.id);
    await expect(book("rrp", "08:00", "c@example.com")).rejects.toBeInstanceOf(SlotUnavailableError);
  });

  it("equilibrato: va a chi ha meno appuntamenti", async () => {
    const r1 = await book("rr", "08:00", "a@example.com"); // pari: Anna per priorità
    const r2 = await book("rr", "09:00", "b@example.com"); // Anna ne ha 1, Bruno 0 -> Bruno
    const r3 = await book("rr", "10:00", "c@example.com"); // 1 a 1 -> Anna
    expect(await hostOf(r1.bookingId)).toBe(A.id);
    expect(await hostOf(r2.bookingId)).toBe(B.id);
    expect(await hostOf(r3.bookingId)).toBe(A.id);
  });

  it("due prenotazioni simultanee sullo stesso slot: finiscono su host diversi", async () => {
    const res = await Promise.allSettled([book("rrp", "08:00", "a@example.com"), book("rrp", "08:00", "b@example.com")]);
    expect(res.every((r) => r.status === "fulfilled")).toBe(true);
    const hosts = await db.select({ h: schema.bookings.hostId }).from(schema.bookings).where(eq(schema.bookings.startsAt, T("08:00")));
    expect(new Set(hosts.map((x) => x.h)).size).toBe(2);
  });

  it("l'evento Google nasce sul calendario dell'host assegnato e le email partono da lui", async () => {
    await book("rrp", "08:00", "a@example.com");
    await book("rrp", "08:00", "b@example.com"); // finisce a Bruno
    expect(vi.mocked(google.createEvent).mock.calls[1][0].refreshToken).toBe("tokB");
    const last = mailer.mock.calls.at(-1)![0];
    expect(last.from.email).toBe("b@imment.it");
  });

  it("riprogrammare tiene lo stesso host quando è libero", async () => {
    await book("rrp", "08:00", "a@example.com"); // Anna
    const mine = await book("rrp", "08:00", "b@example.com"); // Bruno
    const out = await rescheduleByToken(mine.manageToken, T("10:00"), deps());
    expect(await hostOf(out.bookingId)).toBe(B.id); // la priorità avrebbe scelto Anna
  });
});

describe("evento collettivo", () => {
  it("offre solo gli slot liberi per tutti", async () => {
    busyByToken.tokB = [{ start: T("08:00"), end: T("08:30") }];
    const s = await starts("col");
    expect(s).not.toContain(iso("08:00"));
    expect(s).toContain(iso("08:30"));
  });

  it("senza il calendario di un host non offre nulla", async () => {
    await db.delete(schema.calendarConnections).where(eq(schema.calendarConnections.userId, B.id));
    expect(await starts("col")).toEqual([]);
  });

  it("blocca tutti gli host, invita i co-host e li nomina", async () => {
    const r = await book("col", "08:00");
    expect(r.hostName).toBe("Anna e Bruno");
    const ev = vi.mocked(google.createEvent).mock.calls[0][0];
    expect(ev.refreshToken).toBe("tokA");
    expect(ev.guests.map((g) => g.email)).toEqual(["mario@example.com", "b@imment.it"]);
  });

  it("la riga ombra occupa il co-host: gli altri eventi non lo assegnano più", async () => {
    await book("col", "08:00");
    // Anna e Bruno sono entrambi occupati alle 08:00: nessuno slot round robin
    expect(await starts("rrp")).not.toContain(iso("08:00"));
    await expect(book("rrp", "08:00", "x@example.com")).rejects.toBeInstanceOf(SlotUnavailableError);
    const shadow = await db.select().from(schema.bookings).where(eq(schema.bookings.hostId, B.id));
    expect(shadow).toHaveLength(1);
    expect(shadow[0].parentBookingId).not.toBeNull();
  });

  it("annullare dall'ospite libera entrambi gli host", async () => {
    const r = await book("col", "08:00");
    await cancelByToken(r.manageToken, deps());
    const rows = await db.select().from(schema.bookings);
    expect(rows.every((b) => b.status === "cancelled")).toBe(true);
    expect(await starts("col")).toContain(iso("08:00"));
  });

  it("un co-host può annullare dalla dashboard: cade l'intera prenotazione", async () => {
    const r = await book("col", "08:00");
    const shadow = (await db.select().from(schema.bookings).where(eq(schema.bookings.hostId, B.id)))[0];
    await cancelBookingByHost(shadow.id, B.id, deps());
    const rows = await db.select().from(schema.bookings);
    expect(rows.every((b) => b.status === "cancelled")).toBe(true);
    expect((await getBookingByToken(r.manageToken, db))?.attendeeStatus).toBe("cancelled");
  });

  it("riprogrammare sposta anche la riga del co-host", async () => {
    const r = await book("col", "08:00");
    const out = await rescheduleByToken(r.manageToken, T("10:00"), deps());
    const rows = await db.select().from(schema.bookings).where(eq(schema.bookings.status, "confirmed"));
    expect(rows).toHaveLength(2);
    expect(rows.every((b) => b.startsAt.getTime() === T("10:00").getTime())).toBe(true);
    expect(out.hostName).toBe("Anna e Bruno");
  });

  it("se Google fallisce annulla anche la riga del co-host", async () => {
    vi.mocked(google.createEvent).mockRejectedValueOnce(new Error("boom"));
    await expect(book("col", "08:00")).rejects.toThrow();
    const rows = await db.select().from(schema.bookings);
    expect(rows.every((b) => b.status === "cancelled")).toBe(true);
  });
});

describe("host a scelta", () => {
  it("senza scelta non offre slot; con la scelta offre quelli di quella persona", async () => {
    expect(await starts("pick")).toEqual([]);
    busyByToken.tokB = [{ start: T("08:00"), end: T("09:00") }];
    expect(await starts("pick", "anna")).toContain(iso("08:00"));
    expect(await starts("pick", "bruno")).not.toContain(iso("08:00"));
  });

  it("prenota con la persona scelta e la ritrova nella pagina di gestione", async () => {
    const r = await book("pick", "08:00", "m@example.com", { pick: "bruno" });
    expect(await hostOf(r.bookingId)).toBe(B.id);
    const d = await getBookingByToken(r.manageToken, db);
    expect(d).toMatchObject({ publicSlug: "imment", pick: "bruno", hostName: "Bruno" });
  });

  it("una persona che non è tra gli host dell'evento non è prenotabile", async () => {
    await expect(book("pick", "08:00", "m@example.com", { pick: "nessuno" })).rejects.toBeInstanceOf(SlotUnavailableError);
  });
});

describe("indirizzi", () => {
  it("team o evento inesistenti: non trovato", async () => {
    await expect(loadSlots("nonesiste", "rr", day, deps())).rejects.toThrow(/Host non trovato/);
    await expect(loadSlots("imment", "nonesiste", day, deps())).rejects.toBeInstanceOf(NotFoundError);
  });

  it("un evento personale non risponde sotto lo slug del team e viceversa", async () => {
    await db.insert(schema.eventTypes).values({ ownerId: A.id, slug: "mia", title: "Mia", ...baseEvent });
    await expect(loadSlots("imment", "mia", day, deps())).rejects.toBeInstanceOf(NotFoundError);
    await expect(loadSlots("anna", "rr", day, deps())).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("gestione team", () => {
  it("lo slug del team non può coincidere con quello di una persona", async () => {
    const t = await createTeam(B.id, "Anna", db);
    expect(t.slug).toBe("anna-2");
    const t2 = await createTeam(B.id, "Dashboard", db);
    expect(t2.slug).toBe("dashboard-team");
  });

  it("aggiungere chi non ha mai fatto accesso dà un messaggio chiaro", async () => {
    const t = (await db.select().from(schema.teams).where(eq(schema.teams.slug, "imment")))[0];
    await expect(addMemberByEmail(t.id, A.id, "nuovo@imment.it", db)).rejects.toThrow(/non ha ancora fatto accesso/);
    await expect(addMemberByEmail(t.id, A.id, "b@imment.it", db)).rejects.toThrow(/già nel team/);
  });

  it("chi non è nel team non può modificarlo", async () => {
    const [C] = await db.insert(schema.users).values({ email: "c@imment.it", name: "Carla", slug: "carla" }).returning();
    const t = (await db.select().from(schema.teams).where(eq(schema.teams.slug, "imment")))[0];
    await expect(addMemberByEmail(t.id, C.id, "a@imment.it", db)).rejects.toBeInstanceOf(TeamError);
    await expect(removeMember(t.id, C.id, B.id, db)).rejects.toBeInstanceOf(TeamError);
  });

  it("rimuovere una persona la toglie anche dagli eventi, e l'ultima non si può togliere", async () => {
    const t = (await db.select().from(schema.teams).where(eq(schema.teams.slug, "imment")))[0];
    await removeMember(t.id, A.id, B.id, db);
    const hosts = await db.select().from(schema.eventTypeHosts);
    expect(hosts.every((h) => h.userId === A.id)).toBe(true);
    expect(await starts("rr")).not.toEqual([]); // Anna resta
    await expect(removeMember(t.id, A.id, A.id, db)).rejects.toThrow(/almeno una persona/);
  });

  it("elenco eventi: i personali e quelli dei team", async () => {
    await db.insert(schema.eventTypes).values({ ownerId: B.id, slug: "solo-b", title: "Solo B", ...baseEvent });
    const forA = (await listEventsFor(A.id, db)).map((r) => r.event.slug).sort();
    expect(forA).toEqual(["col", "pick", "rr", "rrp"]);
    const forB = (await listEventsFor(B.id, db)).map((r) => r.event.slug).sort();
    expect(forB).toEqual(["col", "pick", "rr", "rrp", "solo-b"]);
  });
});

describe("saveEventType per i team", () => {
  const input = (o: object = {}) => ({
    title: "Nuovo", slug: "nuovo", kind: "one_to_one" as const, capacity: 1, durationMin: 30, bufferBeforeMin: 0, bufferAfterMin: 0,
    minNoticeHours: 4, maxDaysAhead: 60, ...o,
  });
  let teamId: string;
  beforeEach(async () => { teamId = (await db.select().from(schema.teams).where(eq(schema.teams.slug, "imment")))[0].id; });

  it("crea un evento di team con i suoi host", async () => {
    const e = await saveEventType(A.id, null, input({ teamId, mode: "round_robin", hostIds: [A.id, B.id] }), db);
    expect(e).toMatchObject({ teamId, mode: "round_robin" });
    const hosts = await db.select().from(schema.eventTypeHosts).where(eq(schema.eventTypeHosts.eventTypeId, e.id));
    expect(hosts).toHaveLength(2);
  });

  it("controlli: collettivo con una persona sola, persone fuori dal team, gruppo, modalità mancante", async () => {
    await expect(saveEventType(A.id, null, input({ teamId, mode: "collective", hostIds: [A.id] }), db)).rejects.toBeInstanceOf(SetupValidationError);
    const [C] = await db.insert(schema.users).values({ email: "c@imment.it", name: "Carla", slug: "carla" }).returning();
    await expect(saveEventType(A.id, null, input({ teamId, mode: "round_robin", hostIds: [A.id, C.id] }), db)).rejects.toBeInstanceOf(SetupValidationError);
    await expect(saveEventType(A.id, null, input({ teamId, mode: "round_robin", kind: "group", capacity: 10, hostIds: [A.id] }), db)).rejects.toBeInstanceOf(SetupValidationError);
    await expect(saveEventType(A.id, null, input({ teamId, mode: "solo", hostIds: [A.id] }), db)).rejects.toBeInstanceOf(SetupValidationError);
  });

  it("chi non è nel team non crea eventi per il team", async () => {
    const [C] = await db.insert(schema.users).values({ email: "c@imment.it", name: "Carla", slug: "carla" }).returning();
    await expect(saveEventType(C.id, null, input({ teamId, mode: "round_robin", hostIds: [A.id] }), db)).rejects.toThrow(/Team non trovato/);
  });

  it("un altro membro può modificare l'evento, cambiare host e modalità", async () => {
    const e = await saveEventType(A.id, null, input({ teamId, mode: "round_robin", hostIds: [A.id, B.id] }), db);
    const upd = await saveEventType(B.id, e.id, input({ title: "Rinominato", mode: "collective", hostIds: [A.id, B.id] }), db);
    expect(upd).toMatchObject({ title: "Rinominato", mode: "collective", teamId });
    const again = await saveEventType(B.id, e.id, input({ mode: "host_choice", hostIds: [B.id] }), db);
    expect(again.mode).toBe("host_choice");
    const hosts = await db.select().from(schema.eventTypeHosts).where(and(eq(schema.eventTypeHosts.eventTypeId, e.id)));
    expect(hosts.map((h) => h.userId)).toEqual([B.id]);
  });

  it("gli indirizzi sono univoci per team, e uguali a quelli personali non confliggono", async () => {
    await saveEventType(A.id, null, input({ slug: "discovery", teamId, mode: "round_robin", hostIds: [A.id] }), db);
    await expect(saveEventType(A.id, null, input({ slug: "discovery", teamId, mode: "round_robin", hostIds: [A.id] }), db)).rejects.toThrow(/già un evento/);
    await saveEventType(A.id, null, input({ slug: "discovery" }), db); // personale: ok
  });
});
