import express from "express";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { createApp } from "./app.js";
import { authAccess, createAuth } from "./auth.js";
import { readConfig } from "./config.js";
import { createPool } from "./database.js";
import { PostgresStore } from "./postgres-store.js";

const config = readConfig();
const pool = createPool(config.DATABASE_URL);
await pool.query("SELECT 1");
const auth = createAuth(pool, config);
const app = createApp(
  (ownerId) => new PostgresStore(pool, ownerId),
  authAccess(auth),
  config,
);
const client = resolve("dist/client");
if (existsSync(client)) {
  app.use(express.static(client));
  app.get("/{*path}", (_req, res) =>
    res.sendFile(resolve(client, "index.html")),
  );
}
const server = app.listen(config.PORT, config.HOST, () => {
  console.log(`Mental server listening on port ${config.PORT}`);
});
server.on("error", (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    const timeout = setTimeout(() => process.exit(1), 20_000).unref();
    server.close(async () => {
      await pool.end();
      clearTimeout(timeout);
      process.exit();
    });
  });
