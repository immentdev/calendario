import { db, schema } from "./index";
import { runMigrations } from "./migrate";

const { users, eventTypes, availabilityRules } = schema;

/** Dati finti per sviluppare in locale. Non usare su un database di produzione. */
async function main() {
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

  await db.insert(eventTypes).values([
    {
      ownerId: host.id,
      slug: "discovery",
      title: "Discovery call",
      description: "Prima chiamata conoscitiva.",
      durationMin: 30,
      bufferAfterMin: 10,
      customFields: [
        { key: "startup", label: "Nome della startup", type: "text", required: true },
        { key: "sito", label: "Sito web", type: "text", required: false },
        { key: "bisogno", label: "Di cosa hai bisogno?", type: "textarea", required: true },
      ],
    },
    {
      ownerId: host.id,
      slug: "investor-readiness",
      title: "Sessione di Investor Readiness",
      description: "Valutazione del livello IRL e prossimi passi.",
      durationMin: 60,
      bufferBeforeMin: 10,
      bufferAfterMin: 10,
      customFields: [
        { key: "startup", label: "Nome della startup", type: "text", required: true },
        {
          key: "stadio",
          label: "Stadio attuale",
          type: "select",
          required: true,
          options: ["Idea", "MVP", "Primi ricavi", "Crescita"],
        },
        { key: "irl", label: "IRL stimato (1-9)", type: "text", required: false },
        { key: "deck", label: "Hai già un investor deck?", type: "checkbox", required: false },
      ],
    },
    {
      ownerId: host.id,
      slug: "webinar",
      title: "Webinar Imment",
      kind: "group",
      capacity: 50,
      durationMin: 60,
      minNoticeMin: 60 * 24,
    },
  ]);
  console.log("Seed completato.");
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
