import { beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "@/db/schema";

const { users, eventTypes, bookings, attendees } = schema;
const db = drizzle(new PGlite({ extensions: { btree_gist } }), { schema });

let hostId: string;
let oneToOneId: string;
let webinarId: string;

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "./drizzle" });
  const [host] = await db
    .insert(users)
    .values({ email: "a@imment.it", name: "A", slug: "a" })
    .returning();
  hostId = host.id;
  const [e1] = await db
    .insert(eventTypes)
    .values({ ownerId: hostId, slug: "discovery", title: "Discovery", durationMin: 30 })
    .returning();
  oneToOneId = e1.id;
  const [e2] = await db
    .insert(eventTypes)
    .values({
      ownerId: hostId,
      slug: "webinar",
      title: "Webinar",
      kind: "group",
      capacity: 50,
      durationMin: 60,
    })
    .returning();
  webinarId = e2.id;
});

const t = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 1, h, m));

describe("vincoli di prenotazione", () => {
  it("accetta uno slot e rifiuta uno slot sovrapposto dello stesso host", async () => {
    await db.insert(bookings).values({
      eventTypeId: oneToOneId, hostId, startsAt: t(9), endsAt: t(9, 30),
    });
    await expect(
      db.insert(bookings).values({
        eventTypeId: oneToOneId, hostId, startsAt: t(9, 15), endsAt: t(9, 45),
      }),
    ).rejects.toThrow();
  });

  it("accetta slot adiacenti (fine == inizio)", async () => {
    await db.insert(bookings).values({
      eventTypeId: oneToOneId, hostId, startsAt: t(9, 30), endsAt: t(10),
    });
  });

  it("uno slot annullato libera l'orario", async () => {
    const [b] = await db.insert(bookings).values({
      eventTypeId: oneToOneId, hostId, startsAt: t(11), endsAt: t(11, 30),
    }).returning();
    await db.update(bookings).set({ status: "cancelled" }).where(
      (await import("drizzle-orm")).eq(bookings.id, b.id),
    );
    await db.insert(bookings).values({
      eventTypeId: oneToOneId, hostId, startsAt: t(11), endsAt: t(11, 30),
    });
  });

  it("webinar: più attendees sullo stesso slot, ma non due email uguali", async () => {
    const [b] = await db.insert(bookings).values({
      eventTypeId: webinarId, hostId, startsAt: t(15), endsAt: t(16),
    }).returning();
    await db.insert(attendees).values([
      { bookingId: b.id, name: "X", email: "x@example.com" },
      { bookingId: b.id, name: "Y", email: "y@example.com" },
    ]);
    await expect(
      db.insert(attendees).values({ bookingId: b.id, name: "X2", email: "x@example.com" }),
    ).rejects.toThrow();
  });

  it("genera un manage token per ogni attendee", async () => {
    const rows = await db.select().from(attendees);
    expect(new Set(rows.map((r) => r.manageToken)).size).toBe(rows.length);
    expect(rows[0].manageToken).toHaveLength(32);
  });
});
