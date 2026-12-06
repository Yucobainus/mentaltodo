import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { resolve } from "node:path";
import test, { type TestContext } from "node:test";
import type { AddressInfo } from "node:net";
import { createApp } from "../server/app.js";
import { JsonStore } from "../server/store.js";
import type { AppData, Bootstrap } from "../shared/types.js";

const schedule = { type: "daily" as const, days: [], dates: [] };
async function fixture(t: TestContext) {
  await mkdir(resolve("tmp"), { recursive: true });
  const directory = await mkdtemp(resolve("tmp", "deletion-tests-"));
  const file = resolve(directory, "data.json");
  const store = new JsonStore(file);
  const data: AppData = {
    version: 1,
    boards: ["first", "second"].map((id) => ({
      id,
      title: id,
      description: "",
      startDate: "2026-12-01",
      endDate: "2026-12-10",
      color: "#31866c",
    })),
    activities: ["simple", "composite", "timed", "quantity"].map((kind) => ({
      id: kind,
      title: kind,
      description: "",
      category: "Личное",
      icon: "leaf",
      kind: kind as AppData["activities"][number]["kind"],
      targetCount: 10,
      targetSeconds: 3600,
      subtasks: kind === "composite" ? [{ id: "step", title: "Step" }] : [],
      content: "Keep this note",
    })),
    memberships: [],
  };
  for (const board of data.boards)
    for (const activity of data.activities)
      data.memberships.push({
        id: `${board.id}-${activity.id}`,
        boardId: board.id,
        activityId: activity.id,
        addedAt: board.startDate,
        schedule,
        progress: {
          "2026-12-01": {
            value: 1,
            completedSubtasks: activity.subtasks.map((s) => s.id),
          },
        },
        onceProgress: {
          "2026-12-02": { value: 1, completedSubtasks: ["step"] },
        },
        ...(activity.kind === "timed"
          ? {
              tracking: "time",
              targetSeconds: 3600,
              timeSessions: [
                {
                  id: "session",
                  source: "stopwatch",
                  durations: [{ date: "2026-12-01", durationMs: 1000 }],
                },
              ],
            }
          : activity.kind === "quantity"
            ? {
                tracking: "quantity",
                targetCount: 10,
                counts: { "2026-12-01": 5 },
              }
            : {}),
      });
  await store.initialize(() => data);
  const other = new JsonStore(resolve(directory, "other.json"));
  await other.initialize(() => ({
    version: 1,
    boards: [],
    activities: [],
    memberships: [],
  }));
  const server = createApp(
    (owner) => (owner === "a" ? store : other),
    {
      handler: (_req, res) => res.sendStatus(404),
      getUser: async (headers) =>
        headers.cookie
          ? {
              id: headers.cookie === "owner=a" ? "a" : "b",
              name: "QA",
              email: "qa@example.invalid",
            }
          : null,
    },
    { allowedOrigins: ["http://127.0.0.1"] },
    () => "2026-12-06",
  ).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((done, reject) =>
      server.close((error) => (error ? reject(error) : done())),
    );
    if (!resolve(directory).startsWith(resolve("tmp", "deletion-tests-")))
      throw new Error("Unexpected cleanup path");
    await rm(directory, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const call = (
    path: string,
    method = "GET",
    body?: unknown,
    cookie = "owner=a",
    origin = "http://127.0.0.1",
  ) =>
    fetch(base + path, {
      method,
      headers: {
        ...(cookie ? { Cookie: cookie } : {}),
        Origin: origin,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  return { store, call, file };
}

test("deletes require authentication, ownership, and an allowed origin without changing other users", async (t) => {
  const { call, store } = await fixture(t);
  const before = store.read();
  for (const path of [
    "/boards/first",
    "/activities/quantity",
    "/memberships/first-timed",
  ]) {
    assert.equal((await call(path, "DELETE", undefined, "")).status, 401);
    assert.equal(
      (await call(path, "DELETE", undefined, "owner=b")).status,
      404,
    );
    assert.equal(
      (
        await call(
          path,
          "DELETE",
          undefined,
          "owner=a",
          "https://untrusted.invalid",
        )
      ).status,
      403,
    );
    assert.equal((await call(path + "-missing", "DELETE")).status, 404);
  }
  assert.deepEqual(store.read(), before);
});

test("deleting a board removes every history on it, keeps the library and other board, and persists", async (t) => {
  const { call, store, file } = await fixture(t);
  const before = store.read();
  const response = await call("/boards/first", "DELETE");
  assert.equal(response.status, 200);
  const { data } = (await response.json()) as Bootstrap;
  assert.deepEqual(data.activities, before.activities);
  assert.deepEqual(
    data.boards,
    before.boards.filter((b) => b.id !== "first"),
  );
  assert.deepEqual(
    data.memberships,
    before.memberships.filter((m) => m.boardId === "second"),
  );
  assert.equal(
    (
      await call("/memberships/first-timed/time-sessions", "POST", {
        id: "fc116e2a-8213-4843-9eb3-3c36ef72f6d2",
        source: "stopwatch",
        durations: [{ date: "2026-12-01", durationMs: 1000 }],
      })
    ).status,
    404,
  );
  const reopened = new JsonStore(file);
  await reopened.initialize(() => {
    throw new Error("Must restore existing data");
  });
  assert.deepEqual(reopened.read(), data);
  assert.equal((await call("/boards/first", "DELETE")).status, 404);
  assert.equal((await call("/boards/second", "DELETE")).status, 200);
  assert.equal(store.read().boards.length, 0);
  assert.equal(store.read().memberships.length, 0);
  assert.equal(store.read().activities.length, 4);
  assert.equal((await call("/bootstrap")).status, 200);
  assert.equal(
    (
      await call("/boards", "POST", {
        title: "Fresh board",
        startDate: "2026-12-01",
        endDate: "2026-12-10",
      })
    ).status,
    201,
  );
});

test("deleting an activity removes all placements and notes but preserves all unrelated data", async (t) => {
  const { call, store } = await fixture(t);
  for (const id of ["simple", "composite", "timed", "quantity"]) {
    const before = store.read();
    assert.equal((await call(`/activities/${id}`, "DELETE")).status, 200);
    assert.deepEqual(store.read(), {
      ...before,
      activities: before.activities.filter((a) => a.id !== id),
      memberships: before.memberships.filter((m) => m.activityId !== id),
    });
    assert.equal((await call(`/activities/${id}`, "DELETE")).status, 404);
    assert.equal(
      (
        await call("/boards/first/activities", "POST", {
          activityId: id,
          addedAt: "2026-12-01",
          schedule,
        })
      ).status,
      404,
    );
  }
  assert.equal(store.read().boards.length, 2);
});

test("removing one placement leaves the activity and other board history and allows fresh re-adding", async (t) => {
  const { call, store } = await fixture(t);
  const before = store.read();
  assert.equal(
    (await call("/memberships/first-quantity", "DELETE")).status,
    200,
  );
  assert.deepEqual(store.read(), {
    ...before,
    memberships: before.memberships.filter((m) => m.id !== "first-quantity"),
  });
  assert.equal(
    (
      await call("/memberships/first-quantity/progress", "PUT", {
        date: "2026-12-01",
        quantity: 999,
      })
    ).status,
    404,
  );
  const response = await call("/boards/first/activities", "POST", {
    activityId: "quantity",
    addedAt: "2026-12-01",
    schedule,
  });
  assert.equal(response.status, 201);
  const replacement = (
    (await response.json()) as Bootstrap
  ).data.memberships.at(-1)!;
  assert.notEqual(replacement.id, "first-quantity");
  assert.deepEqual(replacement.counts, {});
  assert.equal(
    (await call("/memberships/first-quantity", "DELETE")).status,
    404,
  );
});

test("concurrent deletion and writes cannot recreate deleted placements or lose unrelated updates", async (t) => {
  const { call, store } = await fixture(t);
  const responses = await Promise.all([
    call("/boards/first", "DELETE"),
    call("/memberships/first-quantity/progress", "PUT", {
      date: "2026-12-01",
      quantity: 10,
    }),
    call("/memberships/second-quantity/progress", "PUT", {
      date: "2026-12-01",
      quantity: 20,
    }),
  ]);
  assert.equal(responses[0].status, 200);
  assert.ok([200, 404].includes(responses[1].status));
  assert.equal(responses[2].status, 200);
  assert.ok(store.read().memberships.every((m) => m.boardId === "second"));
  assert.equal(
    store.read().memberships.find((m) => m.id === "second-quantity")!.counts![
      "2026-12-01"
    ],
    20,
  );
});
