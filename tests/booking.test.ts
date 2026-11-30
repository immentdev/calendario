import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "@/db/schema";
import type { Db } from "@/db";
import {
  AlreadyBookedError,
  CalendarError,
  SlotUnavailableError,
  TooManyBookingsError,
  ValidationError,
  createBooking,
  getBookingByToken,
  type GoogleClient,
} from "@/lib/booking";
import { loadSlots } from "@/lib/availability/load";
import { decryptSecret, encryptSecret } from "@/lib/crypto";

const now = new Date("2026-11-01T00:00:00Z");
const day = { from: "2026-12-01", to: "2026-12-01" }; // martedì, 9-13 Roma = 08:00-12:00Z
const T = (hhmm: string) => new Date(`2026-12-01T${hhmm}:00Z`);

let db: Db;

async function setup() {
  db = drizzle(new PGlite({ extensions: { btree_gist } }), { schema }) as unknown as Db;
  await migrate(db as never, { migrationsFolder: "./drizzle" });
  const [host] = await db.insert(schema.users).values({ email: "h@imment.it", name: "Host", slug: "h" }).returning();
  await db.insert(schema.availabilityRules).values({ userId: host.id, weekday: 2, startMinute: 9 * 60, endMinute: 13 * 60 });
  await db.insert(schema.eventTypes).values([
    {
      ownerId: host.id, slug: "discovery", title: "Discovery", durationMin: 30, minNoticeMin: 0,
      customFields: [
        { key: "startup", label: "Startup", type: "text", required: true },
        { key: "stadio", label: "Stadio", type: "select", required: false, options: ["Idea", "MVP"] },
        { key: "deck", label: "Deck", type: "checkbox", required: false },
      ],
    },
    { ownerId: host.id, slug: "webinar", title: "Webinar", kind: "group", capacity: 2, durationMin: 60, minNoticeMin: 0 },
  ]);
  return host;
}

const book = (o: Partial<Parameters<typeof createBooking>[0]> = {}, deps = {}) =>
  createBooking(
    { hostSlug: "h", eventSlug: "discovery", start: T("08:00"), name: "Mario", email: "mario@example.com", answers: { startup: "Acme" }, ...o },
    { db, now, ...deps },
  );

const slots = async (event = "discovery") => (await loadSlots("h", event, day, { db, now })).slots.map((s) => s.start);

beforeEach(setup);
afterEach(async () => { await (db as unknown as { $client: PGlite }).$client.close(); });

describe("createBooking (1:1)", () => {
  it("crea prenotazione e partecipante, e lo slot sparisce", async () => {
    const r = await book();
    expect(r.manageToken).toHaveLength(32);
    expect(r.end).toBe("2026-12-01T08:30:00.000Z");
    expect(await slots()).not.toContain("2026-12-01T08:00:00.000Z");
    const detail = await getBookingByToken(r.manageToken, db);
    expect(detail?.attendeeName).toBe("Mario");
    expect(detail?.eventTitle).toBe("Discovery");
  });

  it("rifiuta uno slot che il motore non offre", async () => {
    await expect(book({ start: T("03:00") })).rejects.toBeInstanceOf(SlotUnavailableError);
    await expect(book({ start: T("08:10") })).rejects.toBeInstanceOf(SlotUnavailableError); // fuori griglia
  });

  it("secondo tentativo sullo stesso slot: non più disponibile", async () => {
    await book();
    await expect(book({ email: "luigi@example.com" })).rejects.toBeInstanceOf(SlotUnavailableError);
  });

  it("due richieste simultanee sullo stesso slot: ne vince una sola", async () => {
    const results = await Promise.allSettled([
      book({ email: "a@example.com" }),
      book({ email: "b@example.com" }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const lost = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(lost.reason).toBeInstanceOf(SlotUnavailableError);
    const rows = await db.select().from(schema.bookings);
    expect(rows.filter((b) => b.status === "confirmed")).toHaveLength(1);
  });

  it("valida i campi custom", async () => {
    await expect(book({ answers: {} })).rejects.toMatchObject({ fields: { startup: "Campo obbligatorio" } });
    await expect(book({ answers: { startup: "A", stadio: "Boh" } })).rejects.toMatchObject({ fields: { stadio: "Scelta non valida" } });
    await expect(book({ email: "non-una-email" })).rejects.toBeInstanceOf(ValidationError);
    await expect(book({ name: "  " })).rejects.toBeInstanceOf(ValidationError);
  });

  it("ignora chiavi sconosciute e normalizza l'email", async () => {
    await book({ email: "  MARIO@Example.com ", answers: { startup: "Acme", hack: "x" } });
    const [a] = await db.select().from(schema.attendees);
    expect(a.email).toBe("mario@example.com");
    expect(a.answers).toEqual({ startup: "Acme", deck: false });
  });

  it("limita le prenotazioni attive per la stessa email", async () => {
    for (const t of ["08:00", "08:30", "09:00"]) await book({ start: T(t) });
    await expect(book({ start: T("09:30") })).rejects.toBeInstanceOf(TooManyBookingsError);
  });
});

describe("createBooking (webinar)", () => {
  const w = (email: string) => book({ eventSlug: "webinar", start: T("08:00"), email, name: email, answers: {} });

  it("più iscritti sullo stesso slot, fino alla capienza", async () => {
    await w("a@example.com");
    await w("b@example.com");
    await expect(w("c@example.com")).rejects.toBeInstanceOf(SlotUnavailableError);
    expect(await db.select().from(schema.bookings)).toHaveLength(1);
    expect(await db.select().from(schema.attendees)).toHaveLength(2);
  });

  it("stessa email due volte: già prenotato", async () => {
    await w("a@example.com");
    await expect(w("a@example.com")).rejects.toBeInstanceOf(AlreadyBookedError);
  });

  it("iscrizioni simultanee: nessun overbooking", async () => {
    const res = await Promise.allSettled(["a", "b", "c", "d"].map((x) => w(`${x}@example.com`)));
    expect(res.filter((r) => r.status === "fulfilled")).toHaveLength(2);
    expect(await db.select().from(schema.attendees)).toHaveLength(2);
    expect(await db.select().from(schema.bookings)).toHaveLength(1);
  });
});

describe("con Google Calendar collegato", () => {
  let google: GoogleClient;
  const busy = vi.fn().mockResolvedValue([]);
  const mailer = vi.fn().mockResolvedValue(undefined);

  beforeEach(async () => {
    const [host] = await db.select().from(schema.users);
    await db.insert(schema.calendarConnections).values({ userId: host.id, refreshToken: "rt" });
    google = {
      createEvent: vi.fn().mockResolvedValue({ eventId: "ev1", meetUrl: "https://meet.google.com/abc-defg-hij" }),
      setGuests: vi.fn().mockResolvedValue(undefined),
      deleteEvent: vi.fn().mockResolvedValue(undefined),
    };
  });

  it("crea l'evento con Meet e salva id e link", async () => {
    const r = await book({}, { google, getGoogleBusy: busy, mailer });
    expect(r.meetUrl).toBe("https://meet.google.com/abc-defg-hij");
    expect(google.createEvent).toHaveBeenCalledOnce();
    const call = (google.createEvent as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(call.guests).toEqual([{ email: "mario@example.com", name: "Mario" }]);
    expect(call.description).toContain("Startup: Acme");
    const [b] = await db.select().from(schema.bookings);
    expect(b.googleEventId).toBe("ev1");
  });

  it("webinar: il secondo iscritto aggiorna gli ospiti dell'evento esistente", async () => {
    const w = (email: string) => book({ eventSlug: "webinar", email, name: email, answers: {} }, { google, getGoogleBusy: busy, mailer });
    await w("a@example.com");
    await w("b@example.com");
    expect(google.createEvent).toHaveBeenCalledOnce();
    const guests = (google.setGuests as ReturnType<typeof vi.fn>).mock.calls[0][0].guests.map((g: { email: string }) => g.email);
    expect(guests.sort()).toEqual(["a@example.com", "b@example.com"]);
  });

  it("se Google fallisce la prenotazione viene annullata e lo slot torna libero", async () => {
    (google.createEvent as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("boom"));
    await expect(book({}, { google, getGoogleBusy: busy, mailer })).rejects.toBeInstanceOf(CalendarError);
    const [b] = await db.select().from(schema.bookings);
    expect(b.status).toBe("cancelled");
    const s = (await loadSlots("h", "discovery", day, { db, now, getGoogleBusy: busy })).slots.map((x) => x.start);
    expect(s).toContain("2026-12-01T08:00:00.000Z");
    // e lo stesso utente può riprovare con Google di nuovo funzionante
    (google.createEvent as ReturnType<typeof vi.fn>).mockResolvedValue({ eventId: "ev2", meetUrl: null });
    await expect(book({}, { google, getGoogleBusy: busy, mailer })).resolves.toMatchObject({ meetUrl: null });
  });
});

describe("cifratura token", () => {
  it("round trip e rifiuto di dati manomessi", () => {
    const enc = encryptSecret("1//refresh-token");
    expect(enc.startsWith("v1:")).toBe(true);
    expect(enc).not.toContain("refresh-token");
    expect(decryptSecret(enc)).toBe("1//refresh-token");
    expect(encryptSecret("x")).not.toBe(encryptSecret("x")); // IV casuale
    const [v, iv, tag, ct] = enc.split(":");
    const bad = [v, iv, tag, Buffer.from("zzzz").toString("base64")].join(":");
    expect(() => decryptSecret(bad)).toThrow();
    void ct;
  });
});
