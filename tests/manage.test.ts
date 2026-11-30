import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import * as schema from "@/db/schema";
import type { Db } from "@/db";
import { SlotUnavailableError, createBooking, type GoogleClient } from "@/lib/booking";
import { loadSlots } from "@/lib/availability/load";
import {
  NotActiveError, NotReschedulableError, cancelBookingByHost, cancelByToken, rescheduleByToken, sendDueReminders,
} from "@/lib/manage";
import { buildRawMessage } from "@/lib/mail";

const now = new Date("2026-11-01T00:00:00Z");
const day = { from: "2026-12-01", to: "2026-12-01" }; // martedì 9-13 Roma = 08:00-12:00Z
const T = (hhmm: string) => new Date(`2026-12-01T${hhmm}:00Z`);

let db: Db;
let google: GoogleClient;
const mailer = vi.fn();
const busy = vi.fn();
const deps = () => ({ db, now, google, mailer, getGoogleBusy: busy });

const book = (o: Partial<Parameters<typeof createBooking>[0]> = {}) =>
  createBooking({ hostSlug: "h", eventSlug: "discovery", start: T("08:00"), name: "Mario", email: "mario@example.com", answers: {}, timezone: "America/New_York", ...o }, deps());
const subjects = () => mailer.mock.calls.map((c) => c[0].mail.subject as string);
const free = async () => (await loadSlots("h", "discovery", day, deps())).slots.map((s) => s.start);

afterEach(async () => { await (db as unknown as { $client: PGlite }).$client.close(); });

beforeEach(async () => {
  db = drizzle(new PGlite({ extensions: { btree_gist } }), { schema }) as unknown as Db;
  await migrate(db as never, { migrationsFolder: "./drizzle" });
  const [host] = await db.insert(schema.users).values({ email: "h@imment.it", name: "Host", slug: "h" }).returning();
  await db.insert(schema.availabilityRules).values({ userId: host.id, weekday: 2, startMinute: 9 * 60, endMinute: 13 * 60 });
  await db.insert(schema.eventTypes).values([
    { ownerId: host.id, slug: "discovery", title: "Discovery", durationMin: 30, minNoticeMin: 0, bufferAfterMin: 10 },
    { ownerId: host.id, slug: "webinar", title: "Webinar", kind: "group", capacity: 5, durationMin: 60, minNoticeMin: 0 },
  ]);
  await db.insert(schema.calendarConnections).values({ userId: host.id, refreshToken: "rt" });
  google = {
    createEvent: vi.fn().mockResolvedValue({ eventId: "ev1", meetUrl: "https://meet.google.com/abc" }),
    setGuests: vi.fn().mockResolvedValue(undefined),
    deleteEvent: vi.fn().mockResolvedValue(undefined),
  };
  mailer.mockReset().mockResolvedValue(undefined);
  busy.mockReset().mockResolvedValue([]);
});

describe("email alla prenotazione", () => {
  it("conferma all'ospite (con link di gestione e fuso suo) e avviso all'host", async () => {
    const r = await book();
    expect(subjects()).toEqual(["Confermato: Discovery con Host", "Nuova prenotazione: Mario · Discovery"]);
    const guest = mailer.mock.calls[0][0];
    expect(guest.mail.to).toBe("mario@example.com");
    expect(guest.mail.text).toContain(`/b/${r.manageToken}`);
    expect(guest.mail.text).toContain("America/New_York");
    expect(guest.mail.text).toContain("03:00–03:30"); // 08:00Z = 03:00 a New York
    expect(guest.from).toEqual({ name: "Host", email: "h@imment.it" });
    expect(mailer.mock.calls[1][0].mail.to).toBe("h@imment.it");
  });

  it("se l'invio email fallisce la prenotazione resta valida", async () => {
    mailer.mockRejectedValue(new Error("gmail down"));
    await expect(book()).resolves.toMatchObject({ meetUrl: "https://meet.google.com/abc" });
  });

  it("senza Google collegato non si inviano email", async () => {
    await db.delete(schema.calendarConnections);
    await book();
    expect(mailer).not.toHaveBeenCalled();
  });
});

describe("annullamento da parte dell'ospite", () => {
  it("libera lo slot, cancella l'evento e avvisa ospite e host", async () => {
    const r = await book();
    mailer.mockClear();
    await cancelByToken(r.manageToken, deps());
    expect(google.deleteEvent).toHaveBeenCalledWith(expect.objectContaining({ eventId: "ev1" }));
    expect(await free()).toContain("2026-12-01T08:00:00.000Z");
    expect(subjects()).toEqual(["Annullato: Discovery con Host", "Prenotazione annullata: Mario · Discovery"]);
  });

  it("non si annulla due volte né una prenotazione già passata", async () => {
    const r = await book();
    await cancelByToken(r.manageToken, deps());
    await expect(cancelByToken(r.manageToken, deps())).rejects.toBeInstanceOf(NotActiveError);
    const r2 = await book({ start: T("09:00") });
    await expect(cancelByToken(r2.manageToken, { ...deps(), now: new Date("2026-12-02T00:00:00Z") })).rejects.toBeInstanceOf(NotActiveError);
  });

  it("webinar: se resta qualcuno aggiorna gli ospiti, se è l'ultimo cancella l'evento", async () => {
    const w = (email: string) => book({ eventSlug: "webinar", email, name: email });
    const a = await w("a@example.com");
    const b = await w("b@example.com");
    await cancelByToken(a.manageToken, deps());
    expect(google.setGuests).toHaveBeenLastCalledWith(expect.objectContaining({ guests: [{ email: "b@example.com", name: "b@example.com" }] }));
    expect(google.deleteEvent).not.toHaveBeenCalled();
    await cancelByToken(b.manageToken, deps());
    expect(google.deleteEvent).toHaveBeenCalledOnce();
    const [bk] = await db.select().from(schema.bookings);
    expect(bk.status).toBe("cancelled");
  });

  it("se Google non risponde l'annullamento nel DB resta valido", async () => {
    const r = await book();
    (google.deleteEvent as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("down"));
    await expect(cancelByToken(r.manageToken, deps())).resolves.toBeTruthy();
    expect(await free()).toContain("2026-12-01T08:00:00.000Z");
  });
});

describe("annullamento da parte dell'host", () => {
  it("annulla tutto lo slot e avvisa ogni iscritto", async () => {
    await book({ eventSlug: "webinar", email: "a@example.com", name: "A" });
    await book({ eventSlug: "webinar", email: "b@example.com", name: "B" });
    const [bk] = await db.select().from(schema.bookings);
    const [host] = await db.select().from(schema.users);
    mailer.mockClear();
    const out = await cancelBookingByHost(bk.id, host.id, deps());
    expect(out.cancelled).toBe(2);
    expect(google.deleteEvent).toHaveBeenCalledOnce();
    expect(mailer.mock.calls.map((c) => c[0].mail.to).sort()).toEqual(["a@example.com", "b@example.com"]);
    expect(mailer.mock.calls[0][0].mail.text).toContain("ha annullato");
  });

  it("un altro host non può annullare prenotazioni non sue", async () => {
    const r = await book();
    const [other] = await db.insert(schema.users).values({ email: "x@imment.it", name: "X", slug: "x" }).returning();
    await expect(cancelBookingByHost(r.bookingId, other.id, deps())).rejects.toThrow();
  });
});

describe("riprogrammazione", () => {
  it("sposta la prenotazione: nuovo slot occupato, vecchio libero, evento sostituito", async () => {
    const r = await book();
    mailer.mockClear();
    const n = await rescheduleByToken(r.manageToken, T("10:00"), deps());
    expect(n.start).toBe("2026-12-01T10:00:00.000Z");
    expect(n.manageToken).not.toBe(r.manageToken);
    const s = await free();
    expect(s).toContain("2026-12-01T08:00:00.000Z");
    expect(s).not.toContain("2026-12-01T10:00:00.000Z");
    expect(google.deleteEvent).toHaveBeenCalledWith(expect.objectContaining({ eventId: "ev1" }));
    expect(google.createEvent).toHaveBeenCalledTimes(2);
    expect(subjects()[0]).toBe("Riprogrammato: Discovery con Host");
  });

  it("si può anticipare di poco anche se il vecchio slot si sovrappone (stessi buffer)", async () => {
    const r = await book({ start: T("09:00") });
    await expect(rescheduleByToken(r.manageToken, T("08:30"), deps())).resolves.toBeTruthy();
  });

  it("se il nuovo slot non è disponibile il vecchio appuntamento resta intatto", async () => {
    const r = await book();
    await book({ start: T("10:00"), email: "altro@example.com" });
    await expect(rescheduleByToken(r.manageToken, T("10:00"), deps())).rejects.toBeInstanceOf(SlotUnavailableError);
    const rows = await db.select().from(schema.attendees).where(eq(schema.attendees.email, "mario@example.com"));
    expect(rows[0].status).toBe("confirmed");
    expect(await free()).not.toContain("2026-12-01T08:00:00.000Z");
    expect(google.deleteEvent).not.toHaveBeenCalled();
  });

  it("i webinar non si riprogrammano", async () => {
    const r = await book({ eventSlug: "webinar" });
    await expect(rescheduleByToken(r.manageToken, T("10:00"), deps())).rejects.toBeInstanceOf(NotReschedulableError);
  });
});

describe("promemoria a 24 ore", () => {
  const backdate = (days: number) =>
    db.update(schema.attendees).set({ createdAt: new Date(T("08:00").getTime() - days * 86400_000) });
  const at = (iso: string) => ({ ...deps(), now: new Date(iso) });

  it("parte una sola volta, nelle 24 ore prima dell'inizio", async () => {
    await book();
    await backdate(10);
    expect(await sendDueReminders(at("2026-11-29T09:00:00Z"))).toEqual({ due: 0, sent: 0 }); // 47 ore prima
    mailer.mockClear();
    expect(await sendDueReminders(at("2026-11-30T09:00:00Z"))).toEqual({ due: 1, sent: 1 }); // 23 ore prima
    expect(subjects()).toEqual(["Promemoria: Discovery con Host"]);
    expect(await sendDueReminders(at("2026-11-30T09:15:00Z"))).toEqual({ due: 0, sent: 0 }); // già inviato
  });

  it("chi prenota con meno di 24 ore di anticipo non riceve il promemoria", async () => {
    await book();
    await backdate(0.5);
    expect(await sendDueReminders(at("2026-11-30T09:00:00Z"))).toEqual({ due: 0, sent: 0 });
  });

  it("niente promemoria per annullate o già iniziate", async () => {
    const r = await book();
    await backdate(10);
    await cancelByToken(r.manageToken, deps());
    expect((await sendDueReminders(at("2026-11-30T09:00:00Z"))).due).toBe(0);
    await book({ start: T("09:00"), email: "b@example.com" });
    await backdate(10);
    expect((await sendDueReminders(at("2026-12-01T09:30:00Z"))).due).toBe(0);
  });

  it("se l'invio fallisce non si segna come inviato e si ritenta", async () => {
    await book();
    await backdate(10);
    mailer.mockRejectedValue(new Error("down"));
    expect(await sendDueReminders(at("2026-11-30T09:00:00Z"))).toEqual({ due: 1, sent: 0 });
    mailer.mockResolvedValue(undefined);
    expect(await sendDueReminders(at("2026-11-30T09:15:00Z"))).toEqual({ due: 1, sent: 1 });
  });
});

describe("messaggio MIME", () => {
  const decode = (raw: string) => Buffer.from(raw, "base64url").toString("utf8");

  it("codifica oggetto e mittente non ASCII e il corpo in base64", () => {
    const raw = buildRawMessage({ name: "Società È", email: "h@imment.it" }, { to: "a@x.it", subject: "Città — è", text: "Ciao è", html: "<p>è</p>" });
    const msg = decode(raw);
    expect(msg).toMatch(/^From: =\?UTF-8\?B\?.+\?= <h@imment.it>/m);
    expect(msg).toMatch(/^Subject: =\?UTF-8\?B\?.+\?=/m);
    expect(msg).toContain("multipart/alternative");
    expect(msg).not.toContain("Ciao è"); // il corpo è in base64
  });

  it("non permette l'iniezione di intestazioni con a-capo", () => {
    const msg = decode(buildRawMessage({ name: "H", email: "h@imment.it" }, { to: "a@x.it\r\nBcc: spia@x.it", subject: "Ciao\r\nBcc: spia@x.it", text: "t", html: "h" }));
    expect(msg.split("\r\n").some((l) => l.startsWith("Bcc:"))).toBe(false);
  });
});
