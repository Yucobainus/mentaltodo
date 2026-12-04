import { parseArgs } from "node:util";
import { readFile } from "node:fs/promises";
import { readConfig } from "./config.js";
import { createPool } from "./database.js";
import { PostgresStore } from "./postgres-store.js";
import type { AppData } from "../shared/types.js";

const { values } = parseArgs({
  options: {
    email: { type: "string" },
    file: { type: "string", default: "data/mental.json" },
  },
});
if (!values.email)
  throw new Error(
    "Укажите владельца: npm run db:import -- --email user@example.com",
  );
const config = readConfig();
const source = JSON.parse(await readFile(values.file, "utf8")) as AppData;
if (
  source.version !== 1 ||
  !Array.isArray(source.activities) ||
  !Array.isArray(source.boards) ||
  !Array.isArray(source.memberships)
)
  throw new Error("Файл не является данными прототипа Mental.");
const pool = createPool(config.DATABASE_URL);
try {
  const result = await pool.query<{ id: string }>(
    'SELECT id FROM "user" WHERE lower(email) = lower($1)',
    [values.email],
  );
  if (result.rows.length !== 1)
    throw new Error("Сначала зарегистрируйте целевой аккаунт.");
  await new PostgresStore(pool, result.rows[0].id).update((draft) => {
    if (
      draft.boards.length ||
      draft.activities.length ||
      draft.memberships.length
    )
      throw new Error(
        "В аккаунте уже есть данные. Импорт остановлен, чтобы их сохранить.",
      );
    Object.assign(draft, source);
  });
  console.log(
    `Импортировано досок: ${source.boards.length}, активностей: ${source.activities.length}. Исходный файл сохранён.`,
  );
} finally {
  await pool.end();
}
