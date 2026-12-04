import { Pool } from "pg";
import { Pool as NeonPool, neonConfig } from "@neondatabase/serverless";
import ws from "ws";

export function createPool(connectionString: string) {
  const parsed = new URL(connectionString);
  if (
    ["require", "prefer", "verify-ca"].includes(
      parsed.searchParams.get("sslmode") ?? "",
    )
  )
    parsed.searchParams.set("sslmode", "verify-full");
  const settings = {
    connectionString: parsed.toString(),
    max: 5,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 15_000,
  };
  // Optional WSS transport supports networks that block outbound PostgreSQL TCP.
  neonConfig.webSocketConstructor = ws;
  const pool = (
    process.env.DATABASE_TRANSPORT === "websocket"
      ? new NeonPool(settings)
      : new Pool(settings)
  ) as Pool;
  pool.on("error", () =>
    console.error(
      "Соединение с PostgreSQL прервано. Следующий запрос попробует подключиться заново.",
    ),
  );
  return pool;
}
