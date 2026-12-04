import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { after, before, test } from "node:test";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { createApp } from "../server/app.js";
import { createSeed } from "../server/seed.js";
import { JsonStore } from "../server/store.js";
import type { Bootstrap } from "../shared/types.js";

let directory: string;
let file: string;
let server: Server;
let base: string;
let store: JsonStore;
before(async () => {
  await mkdir(resolve("tmp"), { recursive: true });
  directory = await mkdtemp(resolve("tmp", "api-tests-"));
  file = resolve(directory, "data.json");
  store = new JsonStore(file);
  await store.initialize(() => createSeed("2026-12-04"));
  server = createApp(
    () => store,
    {
      handler: (_req, res) => {
        res.sendStatus(404);
      },
      async getUser(headers) {
        return headers.cookie === "test_session=allowed"
          ? { id: "test-user", name: "Test", email: "test@example.invalid" }
          : null;
      },
    },
    { allowedOrigins: ["http://127.0.0.1"] },
    () => "2026-12-04",
  ).listen(0, "127.0.0.1");
  await once(server, "listening");
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
after(async () => {
  if (server) {
    server.closeAllConnections();
    await new Promise<void>((done, reject) =>
      server.close((error) => (error ? reject(error) : done())),
    );
  }
  if (directory) {
    if (!resolve(directory).startsWith(resolve("tmp", "api-tests-")))
      throw new Error("Unexpected cleanup path");
    await rm(directory, { recursive: true, force: true });
  }
});
async function api(path: string, method = "GET", body?: unknown) {
  return fetch(`${base}${path}`, {
    method,
    headers: {
      Cookie: "test_session=allowed",
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
test("bootstrap returns typed board data and rejects invalid periods and dates", async () => {
  const response = await api("/bootstrap");
  assert.equal(response.status, 200);
  const body = (await response.json()) as Bootstrap;
  assert.equal(body.today, "2026-12-04");
  assert.equal(body.data.boards.length, 3);
  const badDate = await api("/boards", "POST", {
    title: "Invalid",
    startDate: "2026-02-31",
    endDate: "2026-03-10",
  });
  assert.equal(badDate.status, 400);
  const backwards = await api("/boards", "POST", {
    title: "Invalid",
    startDate: "2026-12-10",
    endDate: "2026-12-01",
  });
  assert.equal(backwards.status, 400);
});
test("composite values are derived on the server and persist when a store is reopened", async () => {
  const response = await api("/memberships/december-morning/progress", "PUT", {
    date: "2026-12-04",
    completedSubtasks: ["water", "stretch", "stretch"],
  });
  assert.equal(response.status, 200);
  const body = (await response.json()) as Bootstrap;
  assert.equal(
    body.data.memberships.find((m) => m.id === "december-morning")!.progress[
      "2026-12-04"
    ].value,
    2 / 3,
  );
  const reopened = new JsonStore(file);
  await reopened.initialize(() => {
    throw new Error("Existing data must not be reseeded");
  });
  assert.equal(
    reopened.read().memberships.find((m) => m.id === "december-morning")!
      .progress["2026-12-04"].value,
    2 / 3,
  );
  assert.equal(
    (
      await api("/memberships/december-morning/progress", "PUT", {
        date: "2026-12-04",
        completedSubtasks: ["unknown"],
      })
    ).status,
    400,
  );
});
test("progress is isolated between boards and future or unplanned marks are rejected", async () => {
  const previous = store
    .read()
    .memberships.find((m) => m.id === "energy-morning")!.progress["2026-12-04"]
    .value;
  assert.equal(
    (
      await api("/memberships/december-morning/progress", "PUT", {
        date: "2026-12-04",
        done: true,
      })
    ).status,
    200,
  );
  assert.equal(
    store.read().memberships.find((m) => m.id === "energy-morning")!.progress[
      "2026-12-04"
    ].value,
    previous,
  );
  assert.equal(
    (
      await api("/memberships/december-reading/progress", "PUT", {
        date: "2026-12-05",
        done: true,
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await api("/memberships/december-movement/progress", "PUT", {
        date: "2026-12-03",
        done: true,
      })
    ).status,
    400,
  );
});
test("adding existing activities validates duplicates and weekly schedules", async () => {
  assert.equal(
    (
      await api("/boards/december/activities", "POST", {
        activityId: "reading",
        addedAt: "2026-12-04",
        schedule: { type: "daily", days: [], dates: [] },
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await api("/boards/december/activities", "POST", {
        activityId: "pause",
        addedAt: "2026-12-04",
        schedule: { type: "weekly", days: [7], dates: [] },
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await api("/boards/december/activities", "POST", {
        activityId: "pause",
        addedAt: "2026-12-04",
        schedule: { type: "weekly", days: [5], dates: [] },
      })
    ).status,
    201,
  );
});
test("concurrent writes are serialized without losing either mutation", async () => {
  const responses = await Promise.all([
    api("/activities/reading/notes", "PATCH", {
      content: "Persistent reading note",
    }),
    api("/activities/morning/notes", "PATCH", {
      content: "Persistent morning note",
    }),
  ]);
  for (const response of responses) assert.equal(response.status, 200);
  const reopened = new JsonStore(file);
  await reopened.initialize(() => createSeed("2026-12-04"));
  assert.equal(
    reopened.read().activities.find((a) => a.id === "reading")!.content,
    "Persistent reading note",
  );
  assert.equal(
    reopened.read().activities.find((a) => a.id === "morning")!.content,
    "Persistent morning note",
  );
});
test("unknown endpoints and cross-origin writes return structured errors", async () => {
  assert.equal((await api("/missing")).status, 404);
  const response = await fetch(`${base}/activities/reading/notes`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Origin: "https://other.example",
    },
    body: JSON.stringify({ content: "Unwanted change" }),
  });
  assert.equal(response.status, 403);
});
