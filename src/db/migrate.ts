import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import { migrate as migratePostgres } from "drizzle-orm/postgres-js/migrator";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { db } from "./index";
import type { Db } from "./index";

export async function runMigrations(target: Db = db) {
  if (process.env.DATABASE_URL && target === db) {
    const client = postgres(process.env.DATABASE_URL, { max: 1, prepare: false });
    await migratePostgres(drizzle(client), { migrationsFolder: "./drizzle" });
    await client.end();
  } else {
    await migratePglite(target, { migrationsFolder: "./drizzle" });
  }
}

if (process.argv[1]?.endsWith("migrate.ts")) {
  runMigrations()
    .then(() => {
      console.log("Migrazioni applicate.");
      process.exit(0);
    })
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
}
