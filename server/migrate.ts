import { getMigrations } from "better-auth/db/migration";
import { readConfig } from "./config.js";
import { createPool } from "./database.js";
import { createAuth } from "./auth.js";
import { appSchema } from "./schema.js";

const config = readConfig();
const migrationUrl = config.DIRECT_DATABASE_URL ?? config.DATABASE_URL;
if (new URL(migrationUrl).hostname.split(".")[0].includes("-pooler"))
  throw new Error(
    "Для миграций нужен DIRECT_DATABASE_URL без -pooler в имени хоста.",
  );
const pool = createPool(migrationUrl);
const lock = await pool.connect();
try {
  await lock.query("SELECT pg_advisory_lock(873420511)");
  const auth = createAuth(pool, config);
  const migration = await getMigrations(auth.options);
  await migration.runMigrations();
  await pool.query(appSchema);
  console.log("Схема авторизации и данных готова.");
} finally {
  await lock.query("SELECT pg_advisory_unlock(873420511)");
  lock.release();
  await pool.end();
}
