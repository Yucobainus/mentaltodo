import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { resolve } from "node:path";
import test, { type TestContext } from "node:test";
import type { AddressInfo } from "node:net";
import { createApp } from "../server/app.js";
import { JsonStore } from "../server/store.js";
import {
  activityStats,
  boardStats,
  isPlanned,
  progressAt,
  progressOnDay,
} from "../shared/stats.js";
import { membershipNodes, placements } from "../shared/tree.js";
import type { AppData, Bootstrap } from "../shared/types.js";

const schedule = { type: "daily", days: [], dates: [] };
const groupBody = () => ({
  title: "Спорт",
  kind: "group",
  category: "Здоровье",
  icon: "movement",
  children: [
    { title: "Отжимания", kind: "quantity", targetCount: 10 },
    { title: "Бег", kind: "timed", targetSeconds: 60 },
    { title: "Растяжка", kind: "simple" },
  ],
});
async function fixture(t: TestContext, body: object = groupBody()) {
  await mkdir(resolve("tmp"), { recursive: true });
  const directory = await mkdtemp(resolve("tmp", "group-tests-"));
  const file = resolve(directory, "a.json");
  const store = new JsonStore(file),
    other = new JsonStore(resolve(directory, "b.json"));
  const empty = (): AppData => ({
    version: 1,
    boards: [],
    activities: [],
    memberships: [],
  });
  await store.initialize(empty);
  await other.initialize(empty);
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
    if (!resolve(directory).startsWith(resolve("tmp", "group-tests-")))
      throw new Error("Unexpected cleanup path");
    await rm(directory, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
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
  const created = await call("/activities", "POST", body);
  assert.equal(created.status, 201);
  const activity = ((await created.json()) as Bootstrap).data.activities[0];
  const roots: string[] = [],
    boards: string[] = [];
  for (const title of ["First", "Second"]) {
    const board = await call("/boards", "POST", {
      title,
      startDate: "2026-12-01",
      endDate: "2026-12-10",
    });
    const id = ((await board.json()) as Bootstrap).data.boards.at(-1)!.id;
    boards.push(id);
    const attached = await call(`/boards/${id}/activities`, "POST", {
      activityId: activity.id,
      addedAt: "2026-12-01",
      schedule,
    });
    assert.equal(attached.status, 201);
    roots.push(
      ((await attached.json()) as Bootstrap).data.memberships.at(-1)!.id,
    );
  }
  const root = (index = 0) =>
    store.read().memberships.find((m) => m.id === roots[index])!;
  const byTitle = (title: string, index = 0) =>
    placements(store.read()).find(
      (p) => p.root.id === roots[index] && p.activity.title === title,
    )!.membership;
  const mark = (id: string, body: object, date = "2026-12-01") =>
    call(`/memberships/${id}/progress`, "PUT", { date, ...body });
  const time = (id: string, durationMs = 30_000, sessionId = randomUUID()) =>
    call(`/memberships/${id}/time-sessions`, "POST", {
      id: sessionId,
      source: "stopwatch",
      durations: [{ date: "2026-12-01", durationMs }],
    });
  const settings = (index: number, patch: object) =>
    call(`/memberships/${roots[index]}`, "PATCH", {
      schedule,
      addedAt: "2026-12-01",
      ...patch,
    });
  return {
    call,
    store,
    file,
    activity,
    roots,
    boards,
    root,
    byTitle,
    mark,
    time,
    settings,
  };
}

test("mixed children keep independent ledgers and roll up fractional period progress exactly once", async (t) => {
  const f = await fixture(t);
  assert.equal(
    (await f.mark(f.byTitle("Отжимания").id, { quantity: 5 })).status,
    200,
  );
  const sessionId = randomUUID();
  assert.equal(
    (await f.time(f.byTitle("Бег").id, 30_000, sessionId)).status,
    201,
  );
  assert.equal(
    (await f.time(f.byTitle("Бег").id, 30_000, sessionId)).status,
    200,
  );
  assert.equal(
    (await f.mark(f.byTitle("Растяжка").id, { done: true })).status,
    200,
  );
  const board = f.store.read().boards[0];
  const stats = activityStats(board, f.root(), "2026-12-06");
  assert.ok(Math.abs(stats.percent - (5 + 5 + 10) / 3) < 1e-10);
  assert.equal(progressAt(board, f.root(), "2026-12-01")?.value, 2 / 3);
  assert.equal(progressOnDay(board, f.root(), "2026-12-01"), 2 / 3);
  assert.equal(
    boardStats(board, f.store.read().memberships, "2026-12-06").percent,
    stats.percent,
  );
  assert.equal(
    boardStats(board, f.store.read().memberships, "2026-12-06").planned,
    10,
  );
  assert.equal(
    activityStats(f.store.read().boards[1], f.root(1), "2026-12-06").percent,
    0,
  );
  assert.equal((await f.mark(f.root().id, { done: true })).status, 400);
  assert.equal(
    (await f.mark(f.byTitle("Отжимания").id, { quantity: 5 }, "2026-12-07"))
      .status,
    400,
  );
  assert.equal(
    (
      await f.call(
        `/memberships/${f.byTitle("Отжимания").id}/progress`,
        "PUT",
        { date: "2026-12-01", quantity: 99 },
        "owner=b",
      )
    ).status,
    404,
  );
  assert.equal(
    (await f.time(f.byTitle("Бег", 1).id, 30_000, sessionId)).status,
    409,
  );
  const reopened = new JsonStore(f.file);
  await reopened.initialize(() => {
    throw new Error("Must restore data");
  });
  assert.deepEqual(reopened.read(), f.store.read());
  await f.mark(f.byTitle("Отжимания").id, { quantity: 100 });
  assert.ok(activityStats(board, f.root(), "2026-12-06").percent < 40);
});

test("groups can nest groups and aggregate by their direct children without double counting", async (t) => {
  const body = groupBody();
  const f = await fixture(t, {
    ...body,
    children: [
      body.children[0],
      {
        title: "Кардио",
        kind: "group",
        children: [body.children[1], body.children[2]],
      },
    ],
  });
  await f.mark(f.byTitle("Отжимания").id, { quantity: 5 });
  await f.time(f.byTitle("Бег").id);
  await f.mark(f.byTitle("Растяжка").id, { done: true });
  assert.equal(
    activityStats(f.store.read().boards[0], f.root(), "2026-12-06").percent,
    6.25,
  );
  assert.equal(
    progressAt(f.store.read().boards[0], f.root(), "2026-12-01")!.value,
    0.625,
  );
  assert.equal(membershipNodes(f.root()).length, 5);
  assert.ok(
    placements(f.store.read()).some((p) => p.path === "Спорт / Кардио / Бег"),
  );
  assert.equal((await f.settings(0, { mode: "once" })).status, 409);
  assert.equal(
    (await f.settings(0, { mode: "once", confirmModeChange: true })).status,
    200,
  );
  assert.ok(membershipNodes(f.root()).every((m) => m.mode === "once"));
  assert.equal(
    activityStats(f.store.read().boards[0], f.root(), "2026-12-06").percent,
    62.5,
  );
  await f.mark(f.byTitle("Отжимания").id, { quantity: 5 }, "2026-12-02");
  await f.time(f.byTitle("Бег").id, 30_000);
  assert.equal(
    activityStats(f.store.read().boards[0], f.root(), "2026-12-06").percent,
    100,
  );
  assert.equal(
    isPlanned(f.store.read().boards[0], f.root(), "2026-12-03"),
    false,
  );
  assert.equal(
    (await f.settings(0, { mode: "repeating", confirmModeChange: true }))
      .status,
    200,
  );
  assert.ok(membershipNodes(f.root()).every((m) => m.mode === "repeating"));
});

test("renaming, reordering, and board-specific goals preserve child identities and raw progress", async (t) => {
  const f = await fixture(t);
  await f.mark(f.byTitle("Отжимания").id, { quantity: 5 });
  const count = f.byTitle("Отжимания");
  assert.equal(
    (
      await f.settings(0, {
        childTargets: [{ activityId: count.activityId, targetCount: 20 }],
      })
    ).status,
    200,
  );
  assert.equal(f.byTitle("Отжимания").targetCount, 20);
  assert.equal(f.byTitle("Отжимания", 1).targetCount, 10);
  const next = structuredClone(f.activity);
  next.children!.reverse();
  next.children!.find((a) => a.id === count.activityId)!.title =
    "Пять отжиманий";
  next.children!.find((a) => a.id === count.activityId)!.targetCount = 30;
  assert.equal(
    (await f.call(`/activities/${next.id}`, "PATCH", next)).status,
    200,
  );
  assert.equal(f.byTitle("Пять отжиманий").id, count.id);
  assert.equal(f.byTitle("Пять отжиманий").counts!["2026-12-01"], 5);
  assert.equal(f.byTitle("Пять отжиманий").targetCount, 20);
  for (const targets of [
    [{ activityId: "foreign", targetCount: 10 }],
    [{ activityId: count.activityId, targetSeconds: 60 }],
    [
      { activityId: count.activityId, targetCount: 20 },
      { activityId: count.activityId, targetCount: 30 },
    ],
  ])
    assert.equal((await f.settings(0, { childTargets: targets })).status, 400);
  const changed = structuredClone(next);
  changed.children!.find((a) => a.id === count.activityId)!.kind = "timed";
  changed.children!.find((a) => a.id === count.activityId)!.targetSeconds = 120;
  assert.equal(
    (await f.call(`/activities/${changed.id}`, "PATCH", changed)).status,
    409,
  );
  assert.equal(
    (
      await f.call(`/activities/${changed.id}`, "PATCH", {
        ...changed,
        confirmProgressChange: true,
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await f.call(`/activities/${next.id}`, "PATCH", {
        ...next,
        confirmProgressChange: true,
      })
    ).status,
    200,
  );
  assert.equal(f.byTitle("Пять отжиманий").counts!["2026-12-01"], 5);
});

test("tree editing rejects foreign and duplicate children atomically and confirms removal with history", async (t) => {
  const f = await fixture(t);
  await f.mark(f.byTitle("Отжимания").id, { quantity: 5 });
  const before = f.store.read();
  for (const children of [
    [{ ...f.activity.children![0], id: "foreign" }],
    [f.activity.children![0], f.activity.children![0]],
  ]) {
    assert.equal(
      (
        await f.call(`/activities/${f.activity.id}`, "PATCH", {
          ...f.activity,
          children,
          confirmProgressChange: true,
        })
      ).status,
      400,
    );
    assert.deepEqual(f.store.read(), before);
  }
  const removedId = f.byTitle("Отжимания").id;
  const next = { ...f.activity, children: f.activity.children!.slice(1) };
  assert.equal(
    (await f.call(`/activities/${next.id}`, "PATCH", next)).status,
    409,
  );
  assert.equal(
    (
      await f.call(`/activities/${next.id}`, "PATCH", {
        ...next,
        confirmProgressChange: true,
      })
    ).status,
    200,
  );
  assert.equal((await f.mark(removedId, { quantity: 9 })).status, 404);
  assert.equal((await f.call(`/boards/${f.boards[0]}`, "DELETE")).status, 200);
  assert.ok(f.store.read().memberships.every((m) => m.boardId !== f.boards[0]));
  assert.equal(
    (await f.call(`/activities/${f.activity.id}`, "DELETE")).status,
    200,
  );
  assert.equal(f.store.read().memberships.length, 0);
});

test("nested checklists preserve step IDs, one-time snapshots, and archived groups through edits", async (t) => {
  const f = await fixture(t, {
    ...groupBody(),
    children: [
      {
        title: "Комплекс",
        kind: "composite",
        subtasks: [{ title: "Первый" }, { title: "Второй" }],
      },
    ],
  });
  const child = f.activity.children![0];
  const placement = f.byTitle("Комплекс");
  assert.equal(
    (await f.mark(placement.id, { completedSubtasks: [child.subtasks[0].id] }))
      .status,
    200,
  );
  assert.equal(
    (await f.settings(0, { mode: "once", confirmModeChange: true })).status,
    200,
  );
  assert.equal(
    progressAt(f.store.read().boards[0], f.root(), "2026-12-03")!.value,
    0.5,
  );
  const renamed = structuredClone(f.activity);
  renamed.children![0].subtasks[0].title = "Переименованный";
  assert.equal(
    (await f.call(`/activities/${renamed.id}`, "PATCH", renamed)).status,
    200,
  );
  assert.equal(f.byTitle("Комплекс").onceProgress!["2026-12-01"].value, 0.5);
  assert.equal(
    (
      await f.call(`/activities/${renamed.id}`, "PATCH", {
        ...renamed,
        kind: "simple",
        children: undefined,
        confirmProgressChange: true,
      })
    ).status,
    200,
  );
  assert.equal((await f.mark(placement.id, { done: true })).status, 404);
  assert.equal(
    (
      await f.call(`/activities/${renamed.id}`, "PATCH", {
        ...renamed,
        confirmProgressChange: true,
      })
    ).status,
    200,
  );
  assert.equal(f.byTitle("Комплекс").onceProgress!["2026-12-01"].value, 0.5);
  const removed = structuredClone(renamed);
  removed.children![0].subtasks = removed.children![0].subtasks.slice(1);
  assert.equal(
    (await f.call(`/activities/${removed.id}`, "PATCH", removed)).status,
    409,
  );
  assert.equal(
    (
      await f.call(`/activities/${removed.id}`, "PATCH", {
        ...removed,
        confirmProgressChange: true,
      })
    ).status,
    200,
  );
  assert.equal(f.byTitle("Комплекс").onceProgress!["2026-12-01"].value, 0);
});

test("large bounded activity trees save successfully and oversized bodies return a clear error", async (t) => {
  const f = await fixture(t);
  const large = {
    ...groupBody(),
    children: Array.from({ length: 20 }, () => ({
      title: "Подактивность",
      kind: "simple",
      description: "a".repeat(2000),
      content: "b".repeat(5000),
    })),
  };
  assert.equal((await f.call("/activities", "POST", large)).status, 201);
  const response = await f.call("/activities", "POST", {
    ...groupBody(),
    description: "a".repeat(2 * 1024 * 1024),
  });
  assert.equal(response.status, 413);
  assert.ok((await response.json()).error);
});

test("group validation bounds depth and node counts and concurrent child writes retain every contribution", async (t) => {
  const f = await fixture(t);
  for (const body of [
    { ...groupBody(), children: [] },
    { ...groupBody(), children: [{ title: "Invalid", kind: "quantity" }] },
  ])
    assert.equal((await f.call("/activities", "POST", body)).status, 400);
  let deep: object = { title: "Leaf", kind: "simple" };
  for (let i = 0; i < 7; i++)
    deep = { title: "Group", kind: "group", children: [deep] };
  assert.equal(
    (await f.call("/activities", "POST", { ...groupBody(), children: [deep] }))
      .status,
    400,
  );
  const wide = Array.from({ length: 10 }, () => ({
    title: "Branch",
    kind: "group",
    children: Array.from({ length: 10 }, () => ({
      title: "Leaf",
      kind: "simple",
    })),
  }));
  assert.equal(
    (await f.call("/activities", "POST", { ...groupBody(), children: wide }))
      .status,
    400,
  );
  const responses = await Promise.all([
    f.mark(f.byTitle("Отжимания").id, { quantity: 5 }),
    f.time(f.byTitle("Бег").id),
    f.mark(f.byTitle("Растяжка").id, { done: true }),
  ]);
  assert.ok(responses.every((r) => r.ok));
  assert.equal(f.byTitle("Отжимания").counts!["2026-12-01"], 5);
  assert.equal(f.byTitle("Бег").timeSessions!.length, 1);
  assert.equal(f.byTitle("Растяжка").progress["2026-12-01"].value, 1);
});
