import { db, schema } from "./index";
import { runMigrations } from "./migrate";
import { STANDARD_EVENTS } from "../lib/templates";

const { users, eventTypes, availabilityRules } = schema;

/** Dati finti per sviluppare in locale. Non usare su un database di produzione. */
async function main() {
  // Il seed crea un utente finto: mai su un database vero.
  if (process.env.DATABASE_URL && process.env.ALLOW_SEED !== "1") {
    throw new Error("DATABASE_URL impostato: il seed è solo per lo sviluppo locale (ALLOW_SEED=1 per forzare).");
  }
  await runMigrations();
  const [host] = await db
    .insert(users)
    .values({ email: "demo@imment.it", name: "Demo Imment", slug: "demo", role: "admin" })
    .onConflictDoNothing()
    .returning();
  if (!host) return console.log("Seed già applicato.");

  await db.insert(availabilityRules).values(
    [1, 2, 3, 4, 5].map((weekday) => ({
      userId: host.id,
      weekday,
      startMinute: 9 * 60,
      endMinute: 18 * 60,
    })),
  );

  await db.insert(eventTypes).values(STANDARD_EVENTS.map((e) => ({ ownerId: host.id, ...e })));
  console.log("Seed completato.");
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
