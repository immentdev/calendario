import { and, asc, eq } from "drizzle-orm";
import { schema, type Db } from "@/db";

const { users, eventTypes, teams, teamMembers, eventTypeHosts } = schema;

export type UserRow = typeof users.$inferSelect;
export type EventRow = typeof eventTypes.$inferSelect;
export type TeamRow = typeof teams.$inferSelect;

export type Target = {
  event: EventRow;
  team: TeamRow | null;
  /** Chi partecipa all'evento, in ordine di priorità. Per gli eventi personali: il proprietario. */
  hosts: UserRow[];
  /** Primo host: il suo fuso orario è il riferimento per le date dell'evento. */
  primary: UserRow;
  /** Primo pezzo dell'indirizzo pubblico: slug dell'utente o del team. */
  publicSlug: string;
};

/**
 * Dall'indirizzo pubblico /{slug}/{evento} all'evento e ai suoi host.
 * `slug` è lo slug di un utente (evento personale) o di un team (evento di team): i due spazi non si sovrappongono.
 * Ritorna null se non esiste, è disattivo o un evento di team non ha nessun host.
 */
export async function resolveTarget(db: Db, slug: string, eventSlug: string): Promise<Target | null> {
  const user = await db.query.users.findFirst({ where: eq(users.slug, slug) });
  if (user) {
    const event = await db.query.eventTypes.findFirst({
      where: and(eq(eventTypes.ownerId, user.id), eq(eventTypes.slug, eventSlug), eq(eventTypes.active, true)),
    });
    if (!event || event.teamId) return null;
    return { event, team: null, hosts: [user], primary: user, publicSlug: user.slug };
  }

  const team = await db.query.teams.findFirst({ where: eq(teams.slug, slug) });
  if (!team) return null;
  const event = await db.query.eventTypes.findFirst({
    where: and(eq(eventTypes.teamId, team.id), eq(eventTypes.slug, eventSlug), eq(eventTypes.active, true)),
  });
  if (!event) return null;
  const rows = await db
    .select({ user: users })
    .from(eventTypeHosts)
    .innerJoin(teamMembers, and(eq(teamMembers.userId, eventTypeHosts.userId), eq(teamMembers.teamId, team.id)))
    .innerJoin(users, eq(users.id, eventTypeHosts.userId))
    .where(eq(eventTypeHosts.eventTypeId, event.id))
    .orderBy(asc(teamMembers.priority), asc(users.name));
  const hosts = rows.map((r) => r.user);
  if (hosts.length === 0) return null;
  return { event, team, hosts, primary: hosts[0], publicSlug: team.slug };
}
