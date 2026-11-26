import { beforeAll, describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "@/db/schema";
import type { Db } from "@/db";
import { NotFoundError, loadSlots } from "@/lib/availability/load";
import { fetchBusy } from "@/lib/google";

const db = drizzle(new PGlite({ extensions: { btree_gist } }), { schema }) as unknown as Db;
const now = new Date("2026-11-01T00:00:00Z");
const day = { from: "2026-12-01", to: "2026-12-01" }; // martedì

let hostId: string;
let irlId: string;
let webinarId: string;

beforeAll(async () => {
  await migrate(db as never, { migrationsFolder: "./drizzle" });
  const [host] = await db.insert(schema.users).values({ email: "h@imment.it", name: "H", slug: "h" }).returning();
  hostId = host.id;
  await db.insert(schema.availabilityRules).values({ userId: hostId, weekday: 2, startMinute: 9 * 60, endMinute: 13 * 60 });
  const [, i, w] = await db
    .insert(schema.eventTypes)
    .values([
      { ownerId: hostId, slug: "discovery", title: "Discovery", durationMin: 30, minNoticeMin: 0 },
      { ownerId: hostId, slug: "irl", title: "IRL", durationMin: 60, bufferBeforeMin: 15, bufferAfterMin: 15, minNoticeMin: 0 },
      { ownerId: hostId, slug: "webinar", title: "Webinar", kind: "group", capacity: 2, durationMin: 60, minNoticeMin: 0 },
    ])
    .returning();
  irlId = i.id; webinarId = w.id;
});

const starts = (r: Awaited<ReturnType<typeof loadSlots>>) => r.slots.map((s) => s.start);

describe("loadSlots", () => {
  it("404 se host o evento non esistono", async () => {
    await expect(loadSlots("nope", "discovery", day, { db, now })).rejects.toBeInstanceOf(NotFoundError);
    await expect(loadSlots("h", "nope", day, { db, now })).rejects.toBeInstanceOf(NotFoundError);
  });

  it("calcola gli slot dalle regole salvate", async () => {
    const r = await loadSlots("h", "discovery", day, { db, now });
    expect(r.slots).toHaveLength(8); // 9-13 a blocchi da 30'
    expect(r.host.timezone).toBe("Europe/Rome");
  });

  it("una prenotazione di un altro evento blocca gli slot, con i SUOI buffer", async () => {
    // IRL 10:00-11:00 Roma (09:00-10:00 UTC), buffer 15' prima e dopo
    await db.insert(schema.bookings).values({
      eventTypeId: irlId, hostId,
      startsAt: new Date("2026-12-01T09:00:00Z"), endsAt: new Date("2026-12-01T10:00:00Z"),
    });
    const s = starts(await loadSlots("h", "discovery", day, { db, now }));
    expect(s).not.toContain("2026-12-01T09:00:00.000Z");
    expect(s).not.toContain("2026-12-01T09:30:00.000Z");
    // 11:00 Roma è dentro il buffer dopo (fino alle 11:15): niente
    expect(s).not.toContain("2026-12-01T10:00:00.000Z");
    expect(s).toContain("2026-12-01T10:30:00.000Z");
    // 09:30-10:00 Roma finisce dentro il buffer prima dell'IRL (occupato da 09:45): escluso
    expect(s).not.toContain("2026-12-01T08:30:00.000Z");
    expect(s).toContain("2026-12-01T08:00:00.000Z"); // 09:00-09:30 Roma: libero
  });

  it("le prenotazioni annullate non bloccano", async () => {
    await db.insert(schema.bookings).values({
      eventTypeId: irlId, hostId, status: "cancelled",
      startsAt: new Date("2026-12-01T08:00:00Z"), endsAt: new Date("2026-12-01T09:00:00Z"),
    });
    const s = starts(await loadSlots("h", "discovery", day, { db, now }));
    expect(s).toContain("2026-12-01T08:00:00.000Z");
  });

  it("webinar: posti rimasti contati dagli attendees confermati", async () => {
    const [b] = await db.insert(schema.bookings).values({
      eventTypeId: webinarId, hostId,
      startsAt: new Date("2026-12-01T11:00:00Z"), endsAt: new Date("2026-12-01T12:00:00Z"),
    }).returning();
    await db.insert(schema.attendees).values([
      { bookingId: b.id, name: "A", email: "a@x.it" },
      { bookingId: b.id, name: "B", email: "b@x.it", status: "cancelled" },
    ]);
    const r = await loadSlots("h", "webinar", day, { db, now });
    expect(r.slots.find((s) => s.start === "2026-12-01T11:00:00.000Z")?.seatsLeft).toBe(1);

    await db.insert(schema.attendees).values({ bookingId: b.id, name: "C", email: "c@x.it" });
    const full = await loadSlots("h", "webinar", day, { db, now });
    expect(starts(full)).not.toContain("2026-12-01T11:00:00.000Z");
  });

  it("con Google collegato usa gli impegni del calendario", async () => {
    await db.insert(schema.calendarConnections).values({ userId: hostId, refreshToken: "rt" });
    const getGoogleBusy = vi.fn().mockResolvedValue([
      { start: new Date("2026-12-01T08:00:00Z"), end: new Date("2026-12-01T08:30:00Z") },
    ]);
    const s = starts(await loadSlots("h", "discovery", day, { db, now, getGoogleBusy }));
    expect(getGoogleBusy).toHaveBeenCalledOnce();
    expect(s).not.toContain("2026-12-01T08:00:00.000Z");
  });

  it("se Google fallisce l'errore sale (nessuno slot, mai slot sbagliati)", async () => {
    const getGoogleBusy = vi.fn().mockRejectedValue(new Error("google down"));
    await expect(loadSlots("h", "discovery", day, { db, now, getGoogleBusy })).rejects.toThrow("google down");
  });
});

describe("google.fetchBusy", () => {
  const tokenOk = new Response(JSON.stringify({ access_token: "at" }));

  it("rinnova il token e legge gli intervalli occupati", async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(tokenOk)
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ calendars: { primary: { busy: [{ start: "2026-12-01T09:00:00Z", end: "2026-12-01T10:00:00Z" }] } } })),
      );
    const out = await fetchBusy(
      { refreshToken: "rt", calendarId: "primary", timeMin: new Date("2026-12-01"), timeMax: new Date("2026-12-02") },
      f as never,
    );
    expect(out).toEqual([{ start: new Date("2026-12-01T09:00:00Z"), end: new Date("2026-12-01T10:00:00Z") }]);
    expect(f.mock.calls[1][1].headers.Authorization).toBe("Bearer at");
  });

  it("lancia se Google risponde con errore o calendario illeggibile", async () => {
    const args = { refreshToken: "rt", calendarId: "primary", timeMin: new Date(), timeMax: new Date() };
    await expect(
      fetchBusy(args, vi.fn().mockResolvedValueOnce(new Response("no", { status: 401 })) as never),
    ).rejects.toThrow();
    await expect(
      fetchBusy(
        args,
        vi.fn()
          .mockResolvedValueOnce(new Response(JSON.stringify({ access_token: "at" })))
          .mockResolvedValueOnce(new Response(JSON.stringify({ calendars: { primary: { errors: [{ reason: "notFound" }] } } }))) as never,
      ),
    ).rejects.toThrow();
  });
});
