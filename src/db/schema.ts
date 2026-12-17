import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  primaryKey,
  type AnyPgColumn,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  date,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const roleEnum = pgEnum("role", ["admin", "member"]);
export const eventKindEnum = pgEnum("event_kind", ["one_to_one", "group"]);
/** solo = un host (evento personale); gli altri sono eventi di team. */
export const schedulingModeEnum = pgEnum("scheduling_mode", ["solo", "round_robin", "collective", "host_choice"]);
/** Round robin: balanced = a chi ha meno appuntamenti, priority = in ordine di priorità. */
export const rrStrategyEnum = pgEnum("rr_strategy", ["balanced", "priority"]);
export const bookingStatusEnum = pgEnum("booking_status", ["confirmed", "cancelled"]);

/** Campo custom del form di prenotazione (salvato in event_types.custom_fields). */
export type CustomField = {
  key: string;
  label: string;
  type: "text" | "textarea" | "select" | "checkbox";
  required: boolean;
  options?: string[];
};

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  image: text("image"),
  /** Parte pubblica dell'URL: /{slug}/{evento} */
  slug: text("slug").notNull().unique(),
  timezone: text("timezone").notNull().default("Europe/Rome"),
  role: roleEnum("role").notNull().default("member"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Token Google per leggere/scrivere il calendario (fase 2: da cifrare a riposo). */
export const calendarConnections = pgTable("calendar_connections", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  refreshToken: text("refresh_token").notNull(),
  scope: text("scope"),
  calendarId: text("calendar_id").notNull().default("primary"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Disponibilità settimanale ricorrente, in minuti dalla mezzanotte nel fuso dell'utente. */
export const availabilityRules = pgTable(
  "availability_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** 0 = domenica … 6 = sabato */
    weekday: integer("weekday").notNull(),
    startMinute: integer("start_minute").notNull(),
    endMinute: integer("end_minute").notNull(),
  },
  (t) => [index("availability_rules_user_idx").on(t.userId)],
);

/** Eccezioni su una data: senza orari = giorno bloccato, con orari = orario speciale. */
export const availabilityOverrides = pgTable(
  "availability_overrides",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    startMinute: integer("start_minute"),
    endMinute: integer("end_minute"),
  },
  (t) => [index("availability_overrides_user_date_idx").on(t.userId, t.date)],
);

/** Team: più persone dietro lo stesso indirizzo pubblico /{slug}/{evento}. Lo slug è nello stesso spazio degli utenti. */
export const teams = pgTable("teams", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const teamMembers = pgTable(
  "team_members",
  {
    teamId: uuid("team_id").notNull().references(() => teams.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    /** Più basso = prima, nel round robin per priorità e come host principale degli eventi collettivi. */
    priority: integer("priority").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.teamId, t.userId] }), index("team_members_user_idx").on(t.userId)],
);

export const eventTypes = pgTable(
  "event_types",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    slug: text("slug").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    kind: eventKindEnum("kind").notNull().default("one_to_one"),
    /** Posti per slot: 1 per le 1:1, N per i webinar. */
    capacity: integer("capacity").notNull().default(1),
    durationMin: integer("duration_min").notNull(),
    bufferBeforeMin: integer("buffer_before_min").notNull().default(0),
    bufferAfterMin: integer("buffer_after_min").notNull().default(0),
    minNoticeMin: integer("min_notice_min").notNull().default(240),
    maxDaysAhead: integer("max_days_ahead").notNull().default(60),
    dailyLimit: integer("daily_limit"),
    customFields: jsonb("custom_fields").$type<CustomField[]>().notNull().default([]),
    active: boolean("active").notNull().default(true),
    /** Valorizzato per gli eventi di team: l'indirizzo pubblico è /{slug del team}/{slug}. */
    teamId: uuid("team_id").references(() => teams.id, { onDelete: "cascade" }),
    mode: schedulingModeEnum("mode").notNull().default("solo"),
    rrStrategy: rrStrategyEnum("rr_strategy").notNull().default("balanced"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("event_types_owner_slug_idx").on(t.ownerId, t.slug).where(sql`${t.teamId} is null`),
    uniqueIndex("event_types_team_slug_idx").on(t.teamId, t.slug).where(sql`${t.teamId} is not null`),
  ],
);

/** Chi partecipa a un evento di team (sottoinsieme dei membri). */
export const eventTypeHosts = pgTable(
  "event_type_hosts",
  {
    eventTypeId: uuid("event_type_id").notNull().references(() => eventTypes.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.eventTypeId, t.userId] })],
);

/**
 * Un booking è lo SLOT occupato sul calendario dell'host.
 * Per le 1:1 ha un solo attendee, per i webinar ne ha fino a `capacity`.
 * Un vincolo di esclusione (vedi migrazione custom) impedisce due slot confermati
 * sovrapposti per lo stesso host: la protezione dalle doppie prenotazioni vive nel DB.
 */
export const bookings = pgTable(
  "bookings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventTypeId: uuid("event_type_id")
      .notNull()
      .references(() => eventTypes.id),
    hostId: uuid("host_id")
      .notNull()
      .references(() => users.id),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    status: bookingStatusEnum("status").notNull().default("confirmed"),
    googleEventId: text("google_event_id"),
    meetUrl: text("meet_url"),
    /** Eventi collettivi: ogni co-host ha una riga "ombra" che punta alla prenotazione principale,
     *  così il vincolo anti-sovrapposizione per host vale anche per lui. */
    parentBookingId: uuid("parent_booking_id").references((): AnyPgColumn => bookings.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("bookings_parent_idx").on(t.parentBookingId),
    index("bookings_host_starts_idx").on(t.hostId, t.startsAt),
    index("bookings_event_type_idx").on(t.eventTypeId, t.startsAt),
  ],
);

export const attendees = pgTable(
  "attendees",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => bookings.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    email: text("email").notNull(),
    /** Risposte ai campi custom: { [key]: valore } */
    answers: jsonb("answers").$type<Record<string, string | boolean>>().notNull().default({}),
    status: bookingStatusEnum("status").notNull().default("confirmed"),
    /** Fuso dell'ospite (IANA), per mostrargli gli orari nel suo fuso in email e pagine. */
    timezone: text("timezone"),
    /** Valorizzato quando il promemoria è partito: evita invii doppi. */
    reminderSentAt: timestamp("reminder_sent_at", { withTimezone: true }),
    /** Token nel link di annulla/riprogramma delle email: nessun login per l'ospite. */
    manageToken: text("manage_token")
      .notNull()
      .unique()
      .default(sql`replace(gen_random_uuid()::text, '-', '')`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("attendees_booking_email_idx").on(t.bookingId, t.email),
  ],
);
