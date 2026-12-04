import express from "express";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { createApp } from "./app.js";
import { createSeed } from "./seed.js";
import { JsonStore } from "./store.js";
import { todayKey } from "../shared/stats.js";

const port = Number(process.env.PORT ?? 3001);
const store = new JsonStore(
  resolve(process.env.DATA_FILE ?? "data/mental.json"),
);
await store.initialize(() => createSeed(todayKey()));
const app = createApp(store);
const client = resolve("dist/client");
if (existsSync(client)) {
  app.use(express.static(client));
  app.get("/{*path}", (_req, res) =>
    res.sendFile(resolve(client, "index.html")),
  );
}
const server = app.listen(port, "127.0.0.1", () => {
  console.log(`Mental API: http://127.0.0.1:${port}`);
});
server.on("error", (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => server.close(() => process.exit()));
}
