import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { drizzle as drizzlePostgres } from "drizzle-orm/postgres-js";
import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import postgres from "postgres";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import * as schema from "./schema";

/**
 * Con DATABASE_URL (Supabase/Postgres) usa Postgres vero.
 * Senza, usa PGlite (Postgres in-process su file) per sviluppare in locale a costo zero.
 */
export type Db = ReturnType<typeof drizzlePglite<typeof schema>>;

const globalForDb = globalThis as unknown as { __db?: Db };

export function createDb(): Db {
  const url = process.env.DATABASE_URL;
  if (url) {
    const client = postgres(url, { max: 5, prepare: false });
    return drizzlePostgres(client, { schema }) as unknown as Db;
  }
  const dir = process.env.PGLITE_DIR ?? "./.data/pglite";
  mkdirSync(dirname(dir), { recursive: true });
  const client = new PGlite(dir, { extensions: { btree_gist } });
  return drizzlePglite(client, { schema });
}

export const db: Db = (globalForDb.__db ??= createDb());
export { schema };
