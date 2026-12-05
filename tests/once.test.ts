import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { resolve } from "node:path";
import test, { type TestContext } from "node:test";
import type { AddressInfo } from "node:net";
import { createApp } from "../server/app.js";
import { JsonStore } from "../server/store.js";
import { activityStats, isPlanned, progressAt } from "../shared/stats.js";
import type { AppData, Bootstrap } from "../shared/types.js";

const daily = { type: "daily" as const, days: [], dates: [] };
async function fixture(t: TestContext) {
  await mkdir(resolve("tmp"), { recursive: true });
  const directory = await mkdtemp(resolve("tmp", "once-tests-"));
  const file = resolve(directory, "data.json");
  const store = new JsonStore(file);
  const data: AppData = {
    version: 1,
    activities: [
      {
        id: "clean",
        title: "Уборка",
        description: "",
        category: "Личное",
        icon: "leaf",
        kind: "composite",
        subtasks: [
          { id: "floor", title: "Полы" },
          { id: "vacuum", title: "Пылесос" },
        ],
        content: "",
      },
    ],
    boards: ["first", "second"].map((id) => ({
      id,
      title: id,
      description: "",
      startDate: "2026-12-01",
      endDate: "2026-12-31",
      color: "#31866c",
    })),
    memberships: ["first", "second"].map((boardId) => ({
      id: boardId,
      boardId,
      activityId: "clean",
      addedAt: "2026-12-01",
      schedule: daily,
      progress: {},
    })),
  };
  await store.initialize(() => data);
  const other = new JsonStore(resolve(directory, "other.json"));
  await other.initialize(() => ({
    version: 1,
    boards: [],
    activities: [],
    memberships: [],
  }));
  let today = "2026-12-04";
  const app = createApp(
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
    () => today,
  );
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((done, reject) =>
      server.close((error) => (error ? reject(error) : done())),
    );
    if (!resolve(directory).startsWith(resolve("tmp", "once-tests-")))
      throw new Error("Unexpected cleanup path");
    await rm(directory, { recursive: true, force: true });
  });
  const call = (
    path: string,
    method = "GET",
    body?: unknown,
    cookie = "owner=a",
  ) =>
    fetch(base + path, {
      method,
      headers: {
        Cookie: cookie,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  async function change(body: object) {
    return call("/memberships/first", "PATCH", {
      schedule: daily,
      addedAt: "2026-12-01",
      ...body,
    });
  }
  async function mark(date: string, body: object) {
    return call("/memberships/first/progress", "PUT", { date, ...body });
  }
  async function reopened() {
    const restored = new JsonStore(file);
    await restored.initialize(() => {
      throw new Error("Data must persist");
    });
    return restored.read();
  }
  return {
    store,
    call,
    change,
    mark,
    reopened,
    clock: (value: string) => {
      today = value;
    },
  };
}

test("new one-time and legacy repeated placements keep separate defaults and simple completion", async (t) => {
  const f = await fixture(t);
  const created = await f.call("/activities", "POST", {
    title: "Разобрать стол",
    category: "Личное",
    icon: "leaf",
    kind: "simple",
  });
  const activity = ((await created.json()) as Bootstrap).data.activities.at(
    -1,
  )!;
  const add = (boardId: string, extra: object) =>
    f.call(`/boards/${boardId}/activities`, "POST", {
      activityId: activity.id,
      addedAt: "2026-12-01",
      schedule: daily,
      ...extra,
    });
  const response = await add("first", { mode: "once" });
  assert.equal(response.status, 201);
  const member = ((await response.json()) as Bootstrap).data.memberships.at(
    -1,
  )!;
  assert.equal(member.mode, "once");
  assert.deepEqual(member.onceProgress, {});
  const repeated = await add("second", {});
  assert.equal(
    ((await repeated.json()) as Bootstrap).data.memberships.at(-1)!.mode,
    "repeating",
  );
  assert.equal(
    (
      await f.call(`/memberships/${member.id}/progress`, "PUT", {
        date: "2026-12-02",
        done: true,
      })
    ).status,
    200,
  );
  let restored = await f.reopened();
  let result = restored.memberships.find((m) => m.id === member.id)!;
  const board = restored.boards[0];
  assert.equal(progressAt(board, result, "2026-12-03")!.value, 1);
  assert.equal(activityStats(board, result, "2026-12-04").percent, 100);
  assert.deepEqual(result.progress, {});
  assert.equal(
    (
      await f.call(`/memberships/${member.id}/progress`, "PUT", {
        date: "2026-12-03",
        done: false,
      })
    ).status,
    200,
  );
  restored = await f.reopened();
  result = restored.memberships.find((m) => m.id === member.id)!;
  assert.equal(progressAt(board, result, "2026-12-04")!.value, 0);
});

test("checklist steps persist across days and reloads without affecting another board or owner", async (t) => {
  const f = await fixture(t);
  assert.equal((await f.change({ mode: "once" })).status, 200);
  assert.equal(
    (await f.mark("2026-12-02", { completedSubtasks: ["floor"] })).status,
    200,
  );
  let data = await f.reopened();
  let member = data.memberships[0];
  assert.deepEqual(progressAt(data.boards[0], member, "2026-12-03"), {
    value: 0.5,
    completedSubtasks: ["floor"],
  });
  assert.equal(
    (
      await f.mark("2026-12-03", {
        completedSubtasks: ["floor", "vacuum", "floor"],
      })
    ).status,
    200,
  );
  data = await f.reopened();
  member = data.memberships[0];
  assert.equal(
    activityStats(data.boards[0], member, "2026-12-04").completed,
    1,
  );
  assert.equal(activityStats(data.boards[0], member, "2026-12-04").planned, 1);
  assert.equal(isPlanned(data.boards[0], member, "2026-12-04"), false);
  assert.equal((await f.mark("2026-12-04", { done: true })).status, 200);
  assert.equal(
    f.store.read().memberships[0].onceProgress!["2026-12-04"],
    undefined,
  );
  assert.deepEqual(data.memberships[1].progress, {});
  assert.equal(data.memberships[1].onceProgress, undefined);
  assert.equal(
    (
      await f.call(
        "/memberships/first/progress",
        "PUT",
        { date: "2026-12-04", done: false },
        "owner=b",
      )
    ).status,
    404,
  );
  assert.equal((await f.mark("2026-12-02", { done: false })).status, 409);
  assert.equal((await f.mark("2026-12-05", { done: false })).status, 400);
  assert.equal(
    (await f.mark("2026-12-04", { completedSubtasks: ["foreign"] })).status,
    400,
  );
  assert.equal((await f.mark("2026-12-04", { done: false })).status, 200);
  data = await f.reopened();
  member = data.memberships[0];
  assert.deepEqual(member.onceProgress!["2026-12-04"], {
    value: 0,
    completedSubtasks: [],
  });
  assert.equal(progressAt(data.boards[0], member, "2026-12-05")!.value, 0);
  assert.equal(progressAt(data.boards[0], member, "2026-12-03")!.value, 1);
  assert.equal(isPlanned(data.boards[0], member, "2026-12-04"), true);
  f.clock("2026-12-05");
  assert.equal(
    (await f.mark("2026-12-05", { completedSubtasks: ["vacuum"] })).status,
    200,
  );
});

test("changing modes requires consent and preserves both the daily and one-time histories", async (t) => {
  const f = await fixture(t);
  await f.mark("2026-12-01", { completedSubtasks: ["floor"] });
  await f.mark("2026-12-02", { completedSubtasks: ["vacuum"] });
  await f.mark("2026-12-03", { completedSubtasks: ["floor", "vacuum"] });
  const original = f.store.read().memberships[0].progress;
  assert.equal((await f.change({ mode: "once" })).status, 409);
  assert.equal(f.store.read().memberships[0].mode, undefined);
  assert.equal(
    (await f.change({ mode: "once", confirmModeChange: true })).status,
    200,
  );
  let data = f.store.read();
  let member = data.memberships[0];
  assert.deepEqual(member.progress, original);
  assert.equal(member.onceProgress!["2026-12-01"].value, 0.5);
  assert.equal(member.onceProgress!["2026-12-02"].value, 1);
  assert.equal(member.onceProgress!["2026-12-03"], undefined);
  assert.equal(isPlanned(data.boards[0], member, "2026-12-03"), false);
  assert.equal((await f.change({})).status, 200);
  assert.equal(f.store.read().memberships[0].mode, "once");
  await f.mark("2026-12-04", { done: false });
  const onceHistory = f.store.read().memberships[0].onceProgress;
  assert.equal((await f.change({ mode: "repeating" })).status, 409);
  assert.equal(
    (await f.change({ mode: "repeating", confirmModeChange: true })).status,
    200,
  );
  assert.deepEqual(f.store.read().memberships[0].progress, original);
  await f.mark("2026-12-04", { done: true });
  assert.equal(
    (await f.change({ mode: "once", confirmModeChange: true })).status,
    200,
  );
  data = await f.reopened();
  member = data.memberships[0];
  assert.deepEqual(member.onceProgress, onceHistory);
  assert.equal(progressAt(data.boards[0], member, "2026-12-04")!.value, 0);
  assert.equal(member.progress["2026-12-04"].value, 1);
  assert.equal((await f.change({ mode: "unknown" })).status, 400);
});

test("editing checklist structure recalculates both histories and keeps zero snapshots", async (t) => {
  const f = await fixture(t);
  await f.change({ mode: "once" });
  await f.mark("2026-12-01", { done: true });
  await f.mark("2026-12-02", { completedSubtasks: ["floor"] });
  const activity = f.store.read().activities[0];
  const { id: _id, ...input } = activity;
  const addition = {
    ...input,
    subtasks: [...activity.subtasks, { title: "Посуда" }],
  };
  assert.equal(
    (await f.call("/activities/clean", "PATCH", addition)).status,
    409,
  );
  assert.equal(
    (
      await f.call("/activities/clean", "PATCH", {
        ...addition,
        confirmProgressChange: true,
      })
    ).status,
    200,
  );
  let data = await f.reopened();
  assert.equal(data.memberships[0].onceProgress!["2026-12-01"].value, 2 / 3);
  assert.equal(data.memberships[0].onceProgress!["2026-12-02"].value, 1 / 3);
  assert.equal(
    (
      await f.call("/activities/clean", "PATCH", {
        ...input,
        subtasks: [activity.subtasks[1]],
        confirmProgressChange: true,
      })
    ).status,
    200,
  );
  data = await f.reopened();
  assert.equal(data.memberships[0].onceProgress!["2026-12-01"].value, 1);
  assert.equal(data.memberships[0].onceProgress!["2026-12-02"].value, 0);
  assert.equal(
    progressAt(data.boards[0], data.memberships[0], "2026-12-03")!.value,
    0,
  );
});
