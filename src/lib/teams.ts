import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { db as defaultDb, schema, type Db } from "@/db";
import { RESERVED_SLUGS, slugify } from "@/lib/slug";

const { users, teams, teamMembers, eventTypes, eventTypeHosts, calendarConnections } = schema;

/** Errore con un messaggio già pronto da mostrare a chi usa la dashboard. */
export class TeamError extends Error {}

export async function isMember(db: Db, teamId: string, userId: string): Promise<boolean> {
  const row = await db.query.teamMembers.findFirst({ where: and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId)) });
  return !!row;
}

async function assertMember(db: Db, teamId: string, userId: string) {
  if (!(await isMember(db, teamId, userId))) throw new TeamError("Non fai parte di questo team.");
}

/** Slug libero tra utenti e team (condividono lo stesso spazio negli indirizzi pubblici). */
async function freeSlug(db: Db, base: string): Promise<string> {
  let slug = RESERVED_SLUGS.has(base) ? `${base}-team` : base;
  for (let i = 2; ; i++) {
    const [u, t] = await Promise.all([
      db.query.users.findFirst({ where: eq(users.slug, slug) }),
      db.query.teams.findFirst({ where: eq(teams.slug, slug) }),
    ]);
    if (!u && !t) return slug;
    slug = `${base.slice(0, 36)}-${i}`;
    if (i > 50) throw new TeamError("Non riusciamo a creare un indirizzo libero: prova un altro nome.");
  }
}

export async function createTeam(userId: string, rawName: string, db: Db = defaultDb) {
  const name = rawName.trim();
  if (name.length < 2 || name.length > 60) throw new TeamError("Il nome del team va da 2 a 60 caratteri.");
  const slug = await freeSlug(db, slugify(name));
  return db.transaction(async (tx) => {
    const [team] = await tx.insert(teams).values({ slug, name, createdBy: userId }).returning();
    await tx.insert(teamMembers).values({ teamId: team.id, userId, priority: 0 });
    return team;
  });
}

export async function addMemberByEmail(teamId: string, actingUserId: string, rawEmail: string, db: Db = defaultDb) {
  await assertMember(db, teamId, actingUserId);
  const email = rawEmail.trim().toLowerCase();
  const user = await db.query.users.findFirst({ where: eq(users.email, email) });
  if (!user) {
    throw new TeamError("Questa persona non ha ancora fatto accesso all'app: chiedile di entrare una volta con il suo account Google Imment, poi riprova.");
  }
  if (await isMember(db, teamId, user.id)) throw new TeamError("È già nel team.");
  const [{ max }] = await db
    .select({ max: sql<number>`coalesce(max(${teamMembers.priority}), 0)::int` })
    .from(teamMembers)
    .where(eq(teamMembers.teamId, teamId));
  await db.insert(teamMembers).values({ teamId, userId: user.id, priority: max + 1 });
  return user;
}

export async function removeMember(teamId: string, actingUserId: string, userId: string, db: Db = defaultDb) {
  await assertMember(db, teamId, actingUserId);
  const members = await db.select({ userId: teamMembers.userId }).from(teamMembers).where(eq(teamMembers.teamId, teamId));
  if (members.length <= 1) throw new TeamError("Un team deve avere almeno una persona.");
  await db.transaction(async (tx) => {
    await tx.delete(teamMembers).where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId)));
    const teamEvents = tx.select({ id: eventTypes.id }).from(eventTypes).where(eq(eventTypes.teamId, teamId));
    await tx.delete(eventTypeHosts).where(and(eq(eventTypeHosts.userId, userId), inArray(eventTypeHosts.eventTypeId, teamEvents)));
  });
}

export async function setMemberPriority(teamId: string, actingUserId: string, userId: string, priority: number, db: Db = defaultDb) {
  await assertMember(db, teamId, actingUserId);
  if (!Number.isInteger(priority) || priority < 0 || priority > 999) throw new TeamError("La priorità va da 0 a 999.");
  await db.update(teamMembers).set({ priority }).where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId)));
}

export async function listTeamsFor(userId: string, db: Db = defaultDb) {
  return db
    .select({ id: teams.id, slug: teams.slug, name: teams.name })
    .from(teamMembers)
    .innerJoin(teams, eq(teams.id, teamMembers.teamId))
    .where(eq(teamMembers.userId, userId))
    .orderBy(asc(teams.name));
}

/** Team con i suoi membri (ordinati per priorità) e se hanno il calendario collegato. Null se non ne fai parte. */
export async function getTeamFor(teamId: string, userId: string, db: Db = defaultDb) {
  if (!(await isMember(db, teamId, userId))) return null;
  const team = await db.query.teams.findFirst({ where: eq(teams.id, teamId) });
  if (!team) return null;
  const members = await db
    .select({
      userId: users.id, name: users.name, email: users.email, slug: users.slug, priority: teamMembers.priority,
      connected: sql<boolean>`${calendarConnections.userId} is not null`,
    })
    .from(teamMembers)
    .innerJoin(users, eq(users.id, teamMembers.userId))
    .leftJoin(calendarConnections, eq(calendarConnections.userId, users.id))
    .where(eq(teamMembers.teamId, teamId))
    .orderBy(asc(teamMembers.priority), asc(users.name));
  const events = await db.select().from(eventTypes).where(eq(eventTypes.teamId, teamId)).orderBy(asc(eventTypes.createdAt));
  return { team, members, events };
}

/** Eventi che l'utente gestisce: i suoi personali e quelli dei suoi team. */
export async function listEventsFor(userId: string, db: Db = defaultDb) {
  const myTeams = db.select({ id: teamMembers.teamId }).from(teamMembers).where(eq(teamMembers.userId, userId));
  const rows = await db
    .select({ event: eventTypes, teamSlug: teams.slug, teamName: teams.name })
    .from(eventTypes)
    .leftJoin(teams, eq(teams.id, eventTypes.teamId))
    .where(or(and(eq(eventTypes.ownerId, userId), isNull(eventTypes.teamId)), inArray(eventTypes.teamId, myTeams)))
    .orderBy(asc(eventTypes.createdAt));
  return rows;
}

/** Un evento da modificare, se l'utente può gestirlo (suo, o di un suo team). */
export async function getEventForEdit(userId: string, id: string, db: Db = defaultDb) {
  const event = await db.query.eventTypes.findFirst({ where: eq(eventTypes.id, id) });
  if (!event) return null;
  if (event.teamId) {
    if (!(await isMember(db, event.teamId, userId))) return null;
  } else if (event.ownerId !== userId) {
    return null;
  }
  const hostIds = (await db.select({ id: eventTypeHosts.userId }).from(eventTypeHosts).where(eq(eventTypeHosts.eventTypeId, id))).map((r) => r.id);
  return { event, hostIds };
}

/** Attiva/disattiva un evento (solo chi può gestirlo). Ritorna false se non esiste o non è tuo. */
export async function setEventActive(userId: string, id: string, active: boolean, db: Db = defaultDb): Promise<boolean> {
  if (!(await getEventForEdit(userId, id, db))) return false;
  await db.update(eventTypes).set({ active }).where(eq(eventTypes.id, id));
  return true;
}
