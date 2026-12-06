import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { resolve } from "node:path";
import test, { type TestContext } from "node:test";
import type { AddressInfo } from "node:net";
import { createApp } from "../server/app.js";
import { syncChildren } from "../server/activity-tree.js";
import { JsonStore } from "../server/store.js";
import { activityStats, progressAt } from "../shared/stats.js";
import { placements } from "../shared/tree.js";
import type { Activity, AppData } from "../shared/types.js";

const schedule = { type: "daily" as const, days: [], dates: [] };
async function fixture(t: TestContext) {
  await mkdir(resolve("tmp"), { recursive: true });
  const directory = await mkdtemp(resolve("tmp", "repetition-tests-"));
  const file = resolve(directory, "a.json");
  const store = new JsonStore(file),
    other = new JsonStore(resolve(directory, "b.json"));
  const make = (kind: Activity["kind"]): Activity => ({
    id: kind,
    title: kind,
    kind,
    description: "",
    category: "Личное",
    icon: "leaf",
    content: "",
    targetCount: 10,
    targetSeconds: 60,
    subtasks:
      kind === "composite"
        ? [
            { id: "one", title: "One" },
            { id: "two", title: "Two" },
          ]
        : [],
  });
  const group: Activity = {
    ...make("group"),
    children: [{ ...make("simple"), id: "nested-flag" }],
  };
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
    activities: [
      make("simple"),
      make("composite"),
      make("quantity"),
      make("timed"),
      group,
    ],
    memberships: [],
  };
  for (const board of data.boards)
    for (const activity of data.activities) {
      const membership: AppData["memberships"][number] = {
        id: `${board.id}-${activity.id}`,
        boardId: board.id,
        activityId: activity.id,
        addedAt: board.startDate,
        schedule,
        progress: {},
        ...(activity.kind === "timed"
          ? { tracking: "time", targetSeconds: 60 }
          : activity.kind === "quantity"
            ? { tracking: "quantity", targetCount: 10 }
            : activity.kind === "group"
              ? { tracking: "group" }
              : {}),
      };
      syncChildren(membership, activity);
      data.memberships.push(membership);
    }
  await store.initialize(() => data);
  await other.initialize(() => ({
    version: 1,
    activities: [],
    boards: [],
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
    if (!resolve(directory).startsWith(resolve("tmp", "repetition-tests-")))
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
  const mark = (
    id: string,
    body: object = { done: true },
    date = "2026-12-02",
  ) => call(`/memberships/${id}/progress`, "PUT", { date, ...body });
  const put = (
    id: string,
    eventId = randomUUID(),
    done = true,
    date = "2026-12-02",
  ) => call(`/memberships/${id}/repetitions/${eventId}`, "PUT", { date, done });
  const member = (id = "first-simple") =>
    placements(store.read()).find((p) => p.membership.id === id)!.membership;
  return { store, file, call, mark, put, member };
}

test("repeat events are idempotent, undoable, and persistent without changing the primary mark", async (t) => {
  const f = await fixture(t),
    id = randomUUID();
  assert.equal((await f.put("first-simple", id)).status, 409);
  assert.equal((await f.mark("first-simple")).status, 200);
  assert.equal((await f.put("first-simple", id)).status, 201);
  assert.equal((await f.put("first-simple", id)).status, 200);
  assert.equal(f.member().repetitions!.length, 1);
  assert.equal(f.member().progress["2026-12-02"].value, 1);
  let stats = activityStats(f.store.read().boards[0], f.member(), "2026-12-06");
  assert.equal(stats.percent, 10);
  assert.equal(stats.overdonePercent, 10);
  assert.equal((await f.put("first-simple", id, false)).status, 200);
  assert.equal((await f.put("first-simple", id, false)).status, 200);
  assert.equal((await f.put("first-simple", id, true)).status, 409);
  assert.equal(f.member().repetitions![0].active, false);
  stats = activityStats(f.store.read().boards[0], f.member(), "2026-12-06");
  assert.equal(stats.percent, 10);
  assert.equal(stats.overdonePercent, 0);
  assert.equal((await f.put("first-simple")).status, 201);
  const reopened = new JsonStore(f.file);
  await reopened.initialize(() => {
    throw new Error("Must restore data");
  });
  assert.deepEqual(reopened.read(), f.store.read());
  assert.equal(f.member("second-simple").repetitions, undefined);
});

test("a repeated checklist keeps step marks intact and its bonus cannot complete a partial primary checklist", async (t) => {
  const f = await fixture(t);
  await f.mark("first-composite", { completedSubtasks: ["one"] });
  assert.equal((await f.put("first-composite")).status, 409);
  await f.mark("first-composite", { completedSubtasks: ["one", "two"] });
  assert.equal((await f.put("first-composite")).status, 201);
  await f.mark("first-composite", { completedSubtasks: ["one"] });
  assert.deepEqual(
    f.member("first-composite").progress["2026-12-02"].completedSubtasks,
    ["one"],
  );
  const stats = activityStats(
    f.store.read().boards[0],
    f.member("first-composite"),
    "2026-12-06",
  );
  assert.equal(stats.percent, 5);
  assert.equal(stats.overdonePercent, 10);
  assert.equal(
    progressAt(
      f.store.read().boards[0],
      f.member("first-composite"),
      "2026-12-02",
    )!.value,
    1.5,
  );
});

test("repeat endpoints validate ownership, dates, types, UUIDs, and global event conflicts", async (t) => {
  const f = await fixture(t);
  await f.mark("first-simple");
  for (const id of ["first-timed", "first-quantity", "first-group"])
    assert.equal((await f.put(id)).status, 400);
  assert.equal((await f.put("missing")).status, 404);
  assert.equal((await f.put("first-simple", "invalid")).status, 400);
  assert.equal(
    (await f.put("first-simple", randomUUID(), true, "2026-12-07")).status,
    400,
  );
  assert.equal(
    (await f.put("first-simple", randomUUID(), true, "2026-11-30")).status,
    400,
  );
  assert.equal((await f.put("first-simple", randomUUID(), false)).status, 404);
  const path = `/memberships/first-simple/repetitions/${randomUUID()}`,
    body = { date: "2026-12-02", done: true };
  assert.equal((await f.call(path, "PUT", body, "owner=b")).status, 404);
  assert.equal((await f.call(path, "PUT", body, "")).status, 401);
  assert.equal(
    (await f.call(path, "PUT", body, "owner=a", "https://untrusted.invalid"))
      .status,
    403,
  );
  const event = randomUUID();
  await f.put("first-simple", event);
  await f.mark("second-simple");
  assert.equal((await f.put("second-simple", event)).status, 409);
  assert.equal(
    (await f.put("first-simple", event, true, "2026-12-03")).status,
    409,
  );
});

test("concurrent retries count once while distinct events all survive, including a nested flag", async (t) => {
  const f = await fixture(t),
    event = randomUUID();
  await f.mark("first-simple");
  const responses = await Promise.all(
    Array.from({ length: 5 }, () => f.put("first-simple", event)),
  );
  assert.equal(responses.filter((r) => r.status === 201).length, 1);
  assert.ok(responses.every((r) => r.ok));
  const distinct = await Promise.all(
    Array.from({ length: 5 }, () => f.put("first-simple")),
  );
  assert.ok(distinct.every((r) => r.status === 201));
  assert.equal(f.member().repetitions!.filter((e) => e.active).length, 6);
  const nested = placements(f.store.read()).find(
    (p) => p.root.id === "first-group" && p.activity.id === "nested-flag",
  )!.membership;
  await f.mark(nested.id);
  assert.equal((await f.put(nested.id)).status, 201);
  const stats = activityStats(
    f.store.read().boards[0],
    f.member("first-group"),
    "2026-12-06",
  );
  assert.equal(stats.percent, 10);
  assert.equal(stats.overdonePercent, 10);
});

test("one-time repeat history is separate from repeating history and does not change primary snapshots", async (t) => {
  const f = await fixture(t);
  await f.mark("first-simple");
  await f.put("first-simple");
  const settings = { schedule, addedAt: "2026-12-01", mode: "once" };
  assert.equal(
    (await f.call("/memberships/first-simple", "PATCH", settings)).status,
    409,
  );
  assert.equal(
    (
      await f.call("/memberships/first-simple", "PATCH", {
        ...settings,
        confirmModeChange: true,
      })
    ).status,
    200,
  );
  assert.equal(
    activityStats(f.store.read().boards[0], f.member(), "2026-12-06")
      .overdonePercent,
    0,
  );
  await f.mark("first-simple", { done: false }, "2026-12-04");
  await f.mark("first-simple", { done: true }, "2026-12-05");
  assert.equal(
    (await f.put("first-simple", randomUUID(), true, "2026-12-03")).status,
    201,
  );
  assert.equal(f.member().onceProgress!["2026-12-02"].value, 1);
  assert.equal(
    activityStats(f.store.read().boards[0], f.member(), "2026-12-06")
      .overdonePercent,
    100,
  );
  await f.call("/memberships/first-simple", "PATCH", {
    ...settings,
    mode: "repeating",
    confirmModeChange: true,
  });
  assert.equal(
    activityStats(f.store.read().boards[0], f.member(), "2026-12-06")
      .overdonePercent,
    10,
  );
});

test("type changes with archived repeat events require confirmation and deletion removes nested events", async (t) => {
  const f = await fixture(t);
  await f.mark("first-simple");
  await f.put("first-simple");
  await f.mark("first-simple", { done: false });
  const original = f.store.read().activities.find((a) => a.id === "simple")!;
  const timed = { ...original, kind: "timed", targetSeconds: 60 };
  assert.equal(
    (await f.call("/activities/simple", "PATCH", timed)).status,
    409,
  );
  assert.equal(
    (
      await f.call("/activities/simple", "PATCH", {
        ...timed,
        confirmProgressChange: true,
      })
    ).status,
    200,
  );
  assert.equal(
    activityStats(f.store.read().boards[0], f.member(), "2026-12-06")
      .overdonePercent,
    0,
  );
  assert.equal(
    (
      await f.call("/activities/simple", "PATCH", {
        ...original,
        confirmProgressChange: true,
      })
    ).status,
    200,
  );
  assert.equal(
    activityStats(f.store.read().boards[0], f.member(), "2026-12-06")
      .overdonePercent,
    10,
  );
  assert.equal((await f.call("/boards/first", "DELETE")).status, 200);
  assert.ok(
    placements(f.store.read()).every((p) => p.membership.boardId !== "first"),
  );
});
