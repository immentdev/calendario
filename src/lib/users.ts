import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { isAdminEmail } from "./domain";
import { RESERVED_SLUGS, slugify } from "./slug";

const { users, teams } = schema;

/** Crea l'utente al primo accesso (slug univoco derivato dal nome) o aggiorna nome/foto. */
export async function upsertUserFromGoogle(p: {
  email: string;
  name?: string | null;
  image?: string | null;
}) {
  const email = p.email.toLowerCase();
  const existing = await db.query.users.findFirst({ where: eq(users.email, email) });
  if (existing) {
    const [updated] = await db
      .update(users)
      .set({ name: p.name ?? existing.name, image: p.image ?? existing.image })
      .where(eq(users.id, existing.id))
      .returning();
    return updated;
  }

  const name = p.name || email.split("@")[0];
  const base = slugify(name);
  let slug = RESERVED_SLUGS.has(base) ? `${base}-1` : base;
  // Lo slug è condiviso con i team: nessuno dei due può prendere l'indirizzo dell'altro.
  for (let i = 2; (await db.query.users.findFirst({ where: eq(users.slug, slug) })) || (await db.query.teams.findFirst({ where: eq(teams.slug, slug) })); i++) {
    slug = `${base}-${i}`;
  }
  const [created] = await db
    .insert(users)
    .values({
      email,
      name,
      image: p.image,
      slug,
      role: isAdminEmail(email) ? "admin" : "member",
    })
    .returning();
  return created;
}
