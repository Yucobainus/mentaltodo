import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { after, before, test } from "node:test";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { createApp } from "../server/app.js";
import { createSeed } from "../server/seed.js";
import { JsonStore } from "../server/store.js";
import type { Activity, Bootstrap } from "../shared/types.js";
import { activityStats } from "../shared/stats.js";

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

async function editingFixture() {
  const created = await api("/activities", "POST", {
    title: "Уборка",
    category: "Личное",
    icon: "leaf",
    kind: "composite",
    subtasks: [{ title: "Вымыть полы" }, { title: "Пропылесосить" }],
    content: "Заметка",
  });
  assert.equal(created.status, 201);
  const activity = ((await created.json()) as Bootstrap).data.activities.at(
    -1,
  )!;
  const memberships = [];
  for (const title of ["Первая", "Вторая"]) {
    const boardResponse = await api("/boards", "POST", {
      title,
      startDate: "2026-12-01",
      endDate: "2026-12-31",
    });
    const board = ((await boardResponse.json()) as Bootstrap).data.boards.at(
      -1,
    )!;
    const response = await api(`/boards/${board.id}/activities`, "POST", {
      activityId: activity.id,
      addedAt: "2026-12-01",
      schedule: { type: "daily", days: [], dates: [] },
    });
    memberships.push(
      ((await response.json()) as Bootstrap).data.memberships.at(-1)!,
    );
  }
  await api(`/memberships/${memberships[0].id}/progress`, "PUT", {
    date: "2026-12-03",
    completedSubtasks: [activity.subtasks[0].id],
  });
  await api(`/memberships/${memberships[1].id}/progress`, "PUT", {
    date: "2026-12-04",
    done: true,
  });
  return {
    activity,
    memberships: memberships.map(
      (m) => store.read().memberships.find((item) => item.id === m.id)!,
    ),
  };
}
function activityInput(activity: Activity) {
  const { id: _id, ...input } = activity;
  return input;
}

test("editing an activity preserves step identities and marks when renaming and reordering", async () => {
  const { activity, memberships } = await editingFixture();
  const response = await api(`/activities/${activity.id}`, "PATCH", {
    ...activityInput(activity),
    title: "Уборка дома",
    content: "Обновлённая заметка",
    subtasks: [...activity.subtasks]
      .reverse()
      .map((s) => ({ ...s, title: s.title + "!" })),
  });
  assert.equal(response.status, 200);
  const { data } = (await response.json()) as Bootstrap;
  const updated = data.activities.find((a) => a.id === activity.id)!;
  assert.equal(updated.title, "Уборка дома");
  assert.equal(updated.content, "Обновлённая заметка");
  assert.deepEqual(
    updated.subtasks.map((s) => s.id),
    activity.subtasks.map((s) => s.id).reverse(),
  );
  for (const membership of memberships)
    assert.deepEqual(
      data.memberships.find((m) => m.id === membership.id)!.progress,
      membership.progress,
    );
});

test("structural edits require explicit confirmation and recalculate progress on every board", async () => {
  const { activity, memberships } = await editingFixture();
  const input = {
    ...activityInput(activity),
    subtasks: [...activity.subtasks, { title: "Помыть посуду" }],
  };
  assert.equal(
    (await api(`/activities/${activity.id}`, "PATCH", input)).status,
    409,
  );
  assert.deepEqual(
    store.read().activities.find((a) => a.id === activity.id),
    activity,
  );
  const response = await api(`/activities/${activity.id}`, "PATCH", {
    ...input,
    confirmProgressChange: true,
  });
  assert.equal(response.status, 200);
  const { data } = (await response.json()) as Bootstrap;
  const updated = data.activities.find((a) => a.id === activity.id)!;
  assert.equal(updated.subtasks.length, 3);
  assert.ok(updated.subtasks[2].id);
  assert.equal(
    data.memberships.find((m) => m.id === memberships[0].id)!.progress[
      "2026-12-03"
    ].value,
    1 / 3,
  );
  assert.equal(
    data.memberships.find((m) => m.id === memberships[1].id)!.progress[
      "2026-12-04"
    ].value,
    2 / 3,
  );
  const removal = await api(`/activities/${activity.id}`, "PATCH", {
    ...activityInput(updated),
    subtasks: [updated.subtasks[1]],
    confirmProgressChange: true,
  });
  assert.equal(removal.status, 200);
  const next = ((await removal.json()) as Bootstrap).data;
  assert.equal(
    next.memberships.find((m) => m.id === memberships[0].id)!.progress[
      "2026-12-03"
    ],
    undefined,
  );
  assert.deepEqual(
    next.memberships.find((m) => m.id === memberships[1].id)!.progress[
      "2026-12-04"
    ],
    { value: 1, completedSubtasks: [updated.subtasks[1].id] },
  );
});

test("type conversions keep completed days and require acknowledgement for partial days", async () => {
  const { activity, memberships } = await editingFixture();
  const simple = { ...activityInput(activity), kind: "simple", subtasks: [] };
  assert.equal(
    (await api(`/activities/${activity.id}`, "PATCH", simple)).status,
    409,
  );
  const response = await api(`/activities/${activity.id}`, "PATCH", {
    ...simple,
    confirmProgressChange: true,
  });
  assert.equal(response.status, 200);
  const data = ((await response.json()) as Bootstrap).data;
  assert.deepEqual(
    data.memberships.find((m) => m.id === memberships[0].id)!.progress,
    {},
  );
  assert.deepEqual(
    data.memberships.find((m) => m.id === memberships[1].id)!.progress[
      "2026-12-04"
    ],
    { value: 1, completedSubtasks: [] },
  );
  const composite = await api(`/activities/${activity.id}`, "PATCH", {
    ...simple,
    kind: "composite",
    subtasks: [{ title: "Первый" }, { title: "Второй" }],
    confirmProgressChange: true,
  });
  assert.equal(composite.status, 200);
  const restored = ((await composite.json()) as Bootstrap).data;
  const updated = restored.activities.find((a) => a.id === activity.id)!;
  assert.deepEqual(
    restored.memberships.find((m) => m.id === memberships[1].id)!.progress[
      "2026-12-04"
    ],
    { value: 1, completedSubtasks: updated.subtasks.map((s) => s.id) },
  );
});

test("activity editing rejects foreign, duplicate, and empty step identifiers atomically", async () => {
  const { activity } = await editingFixture();
  for (const subtasks of [
    [{ id: "unknown", title: "Чужой" }],
    [{ id: "", title: "Пустой" }],
    [activity.subtasks[0], activity.subtasks[0]],
  ]) {
    assert.equal(
      (
        await api(`/activities/${activity.id}`, "PATCH", {
          ...activityInput(activity),
          subtasks,
          confirmProgressChange: true,
        })
      ).status,
      400,
    );
    assert.deepEqual(
      store.read().activities.find((a) => a.id === activity.id),
      activity,
    );
  }
  assert.equal(
    (await api("/activities/missing", "PATCH", activityInput(activity))).status,
    404,
  );
  assert.equal(
    (
      await fetch(`${base}/activities/${activity.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(activityInput(activity)),
      })
    ).status,
    401,
  );
});

test("membership settings affect only one board and retain historical progress", async () => {
  const { activity, memberships } = await editingFixture();
  const response = await api(`/memberships/${memberships[0].id}`, "PATCH", {
    addedAt: "2026-12-04",
    schedule: { type: "weekly", days: [5], dates: [] },
    boardId: memberships[1].boardId,
  });
  assert.equal(response.status, 200);
  const data = ((await response.json()) as Bootstrap).data;
  const updated = data.memberships.find((m) => m.id === memberships[0].id)!;
  assert.equal(updated.activityId, activity.id);
  assert.equal(updated.boardId, memberships[0].boardId);
  assert.equal(updated.addedAt, "2026-12-04");
  assert.deepEqual(updated.progress, memberships[0].progress);
  assert.deepEqual(updated.schedule.days, [5]);
  assert.deepEqual(
    data.memberships.find((m) => m.id === memberships[1].id),
    memberships[1],
  );
  for (const input of [
    { addedAt: "2027-01-01", schedule: updated.schedule },
    {
      addedAt: "2026-12-04",
      schedule: { type: "weekly", days: [7], dates: [] },
    },
  ])
    assert.equal(
      (await api(`/memberships/${updated.id}`, "PATCH", input)).status,
      400,
    );
  assert.equal(
    (
      await api("/memberships/missing", "PATCH", {
        addedAt: updated.addedAt,
        schedule: updated.schedule,
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await fetch(`${base}/memberships/${updated.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          addedAt: updated.addedAt,
          schedule: updated.schedule,
        }),
      })
    ).status,
    401,
  );
});

async function timeFixture() {
  const created = await api("/activities", "POST", {
    title: "Чтение",
    category: "Развитие",
    icon: "book",
    kind: "timed",
    targetSeconds: 3600,
  });
  assert.equal(created.status, 201);
  const activity = ((await created.json()) as Bootstrap).data.activities.at(
    -1,
  )!;
  const members = [];
  for (const title of ["Чтение 1", "Чтение 2"]) {
    const boardResponse = await api("/boards", "POST", {
      title,
      startDate: "2026-12-01",
      endDate: "2026-12-10",
    });
    const board = ((await boardResponse.json()) as Bootstrap).data.boards.at(
      -1,
    )!;
    const response = await api(`/boards/${board.id}/activities`, "POST", {
      activityId: activity.id,
      addedAt: "2026-12-01",
      schedule: { type: "daily", days: [], dates: [] },
    });
    assert.equal(response.status, 201);
    members.push(
      ((await response.json()) as Bootstrap).data.memberships.at(-1)!,
    );
  }
  return { activity, members };
}
test("time sessions add small durations and retries are idempotent even after allocation changes", async () => {
  const { members } = await timeFixture();
  const input = {
    id: randomUUID(),
    source: "stopwatch",
    durations: [
      { date: "2026-12-02", durationMs: 1800_000 },
      { date: "2026-12-01", durationMs: 250 },
    ],
  };
  assert.equal(
    (await api(`/memberships/${members[0].id}/time-sessions`, "POST", input))
      .status,
    201,
  );
  assert.equal(
    (
      await api(`/memberships/${members[0].id}/time-sessions`, "POST", {
        ...input,
        durations: [...input.durations].reverse(),
      })
    ).status,
    200,
  );
  assert.equal(
    (await api(`/memberships/${members[1].id}/time-sessions`, "POST", input))
      .status,
    409,
  );
  assert.equal(
    (
      await api(`/memberships/${members[0].id}/time-sessions`, "POST", {
        ...input,
        source: "pomodoro",
      })
    ).status,
    409,
  );
  const data = store.read();
  const m = data.memberships.find((m) => m.id === members[0].id)!;
  assert.equal(m.timeSessions!.length, 1);
  const result = activityStats(
    data.boards.find((b) => b.id === m.boardId)!,
    m,
    "2026-12-04",
  );
  assert.equal(result.trackedMs, 1800_250);
  assert.equal(result.targetMs, 10 * 3600_000);
  assert.deepEqual(
    data.memberships.find((m) => m.id === members[1].id)!.timeSessions,
    [],
  );
  const reopened = new JsonStore(file);
  await reopened.initialize(() => {
    throw new Error("Must persist");
  });
  assert.deepEqual(
    reopened.read().memberships.find((m) => m.id === members[0].id)!
      .timeSessions,
    m.timeSessions,
  );
});

test("time input validates ownership, types, dates, duration bounds and goals", async () => {
  const { activity, members } = await timeFixture();
  const body = {
    id: randomUUID(),
    source: "stopwatch",
    durations: [{ date: "2026-12-02", durationMs: 1000 }],
  };
  assert.equal(
    (await api("/memberships/missing/time-sessions", "POST", body)).status,
    404,
  );
  assert.equal(
    (await api("/memberships/december-reading/time-sessions", "POST", body))
      .status,
    400,
  );
  assert.equal(
    (
      await fetch(`${base}/memberships/${members[0].id}/time-sessions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
    ).status,
    401,
  );
  for (const durations of [
    [{ date: "2026-12-05", durationMs: 1000 }],
    [{ date: "2026-11-30", durationMs: 1000 }],
    [{ date: "2026-02-31", durationMs: 1000 }],
    [{ date: "2026-12-02", durationMs: 0 }],
    [{ date: "2026-12-02", durationMs: 86_400_001 }],
    [body.durations[0], body.durations[0]],
  ])
    assert.equal(
      (
        await api(`/memberships/${members[0].id}/time-sessions`, "POST", {
          ...body,
          durations,
        })
      ).status,
      400,
    );
  assert.equal(
    (
      await api(`/memberships/${members[0].id}/progress`, "PUT", {
        date: "2026-12-02",
        done: true,
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await api("/activities", "POST", {
        title: "Нет цели",
        category: "Личное",
        icon: "book",
        kind: "timed",
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await api(`/memberships/${members[0].id}`, "PATCH", {
        addedAt: "2026-12-01",
        schedule: members[0].schedule,
        targetSeconds: 0,
      })
    ).status,
    400,
  );
  assert.equal(
    store.read().activities.find((a) => a.id === activity.id)!.kind,
    "timed",
  );
});

test("changing a time goal or activity type preserves sessions and board-specific targets", async () => {
  const { activity, members } = await timeFixture();
  const input = {
    id: randomUUID(),
    source: "pomodoro",
    durations: [{ date: "2026-12-03", durationMs: 1800_000 }],
  };
  await api(`/memberships/${members[0].id}/time-sessions`, "POST", input);
  const settings = {
    schedule: { type: "weekly", days: [2], dates: [] },
    addedAt: "2026-12-01",
    targetSeconds: 1800,
  };
  assert.equal(
    (await api(`/memberships/${members[0].id}`, "PATCH", settings)).status,
    200,
  );
  let data = store.read();
  let m = data.memberships.find((m) => m.id === members[0].id)!;
  assert.equal(
    activityStats(data.boards.find((b) => b.id === m.boardId)!, m, "2026-12-04")
      .totalPercent,
    50,
  );
  assert.equal(
    data.memberships.find((m) => m.id === members[1].id)!.targetSeconds,
    3600,
  );
  const simple = { ...activityInput(activity), kind: "simple", subtasks: [] };
  assert.equal(
    (await api(`/activities/${activity.id}`, "PATCH", simple)).status,
    409,
  );
  assert.equal(
    (
      await api(`/activities/${activity.id}`, "PATCH", {
        ...simple,
        confirmProgressChange: true,
      })
    ).status,
    200,
  );
  data = store.read();
  m = data.memberships.find((m) => m.id === members[0].id)!;
  assert.equal(m.tracking, undefined);
  assert.equal(m.timeSessions!.length, 1);
  assert.equal(
    (
      await api(`/activities/${activity.id}`, "PATCH", {
        ...activityInput(activity),
        targetSeconds: 7200,
        confirmProgressChange: true,
      })
    ).status,
    200,
  );
  data = store.read();
  m = data.memberships.find((m) => m.id === members[0].id)!;
  assert.equal(m.tracking, "time");
  assert.equal(m.targetSeconds, 1800);
  assert.equal(m.timeSessions!.length, 1);
});

test("quantity API validates counts, preserves raw results, and keeps boards independent", async () => {
  const activityBody = {
    title: "10 отжиманий",
    kind: "quantity",
    targetCount: 10,
    category: "Здоровье",
    icon: "movement",
  };
  for (const targetCount of [undefined, 0, -1, 1.5, 1_000_001])
    assert.equal(
      (await api("/activities", "POST", { ...activityBody, targetCount }))
        .status,
      400,
    );
  const created = await api("/activities", "POST", activityBody);
  assert.equal(created.status, 201);
  const activity = ((await created.json()) as Bootstrap).data.activities.at(
    -1,
  )!;
  const memberships: string[] = [];
  let boardId = "";
  const schedule = { type: "daily", days: [], dates: [] };
  for (const targetCount of [10, 20]) {
    const boardRes = await api("/boards", "POST", {
      title: "Count board",
      startDate: "2026-12-01",
      endDate: "2026-12-10",
    });
    boardId = ((await boardRes.json()) as Bootstrap).data.boards.at(-1)!.id;
    const attached = await api(`/boards/${boardId}/activities`, "POST", {
      activityId: activity.id,
      addedAt: "2026-12-01",
      schedule,
      targetCount,
    });
    assert.equal(attached.status, 201);
    memberships.push(
      ((await attached.json()) as Bootstrap).data.memberships.at(-1)!.id,
    );
  }
  const path = `/memberships/${memberships[0]}/progress`;
  for (const quantity of [-1, 0.5, 1_000_001, "5"])
    assert.equal(
      (await api(path, "PUT", { date: "2026-12-02", quantity })).status,
      400,
    );
  for (const body of [
    { date: "2026-12-02", done: true },
    { date: "2026-12-02", quantity: 5, done: true },
    { date: "2026-12-05", quantity: 5 },
    { date: "2026-11-30", quantity: 5 },
  ])
    assert.equal((await api(path, "PUT", body)).status, 400);
  for (const quantity of [5, 5])
    assert.equal(
      (await api(path, "PUT", { date: "2026-12-02", quantity })).status,
      200,
    );
  let data = store.read();
  let m = data.memberships.find((m) => m.id === memberships[0])!;
  const board = data.boards.find((b) => b.id === m.boardId)!;
  assert.equal(activityStats(board, m, "2026-12-04").percent, 5);
  assert.deepEqual(
    data.memberships.find((m) => m.id === memberships[1])!.counts,
    {},
  );
  const edit = { addedAt: "2026-12-01", schedule, targetCount: 20 };
  assert.equal((await api(`/memberships/${m.id}`, "PATCH", edit)).status, 200);
  m = store.read().memberships.find((m) => m.id === memberships[0])!;
  assert.equal(m.counts!["2026-12-02"], 5);
  assert.equal(activityStats(board, m, "2026-12-04").percent, 2.5);
  assert.equal(
    (
      await api(`/activities/${activity.id}`, "PATCH", {
        ...activityBody,
        targetCount: 30,
      })
    ).status,
    200,
  );
  assert.equal(
    store.read().memberships.find((m) => m.id === memberships[0])!.targetCount,
    20,
  );
  const otherKind = { ...activityBody, kind: "simple", targetCount: undefined };
  assert.equal(
    (await api(`/activities/${activity.id}`, "PATCH", otherKind)).status,
    409,
  );
  assert.equal(
    (
      await api(`/activities/${activity.id}`, "PATCH", {
        ...otherKind,
        confirmProgressChange: true,
      })
    ).status,
    200,
  );
  assert.equal(
    (await api(path, "PUT", { date: "2026-12-02", quantity: 5 })).status,
    400,
  );
  assert.equal(
    (
      await api(`/activities/${activity.id}`, "PATCH", {
        ...activityBody,
        confirmProgressChange: true,
      })
    ).status,
    200,
  );
  m = store.read().memberships.find((m) => m.id === memberships[0])!;
  assert.equal(m.counts!["2026-12-02"], 5);
  assert.equal(m.tracking, "quantity");
  assert.equal(
    (await api(`/memberships/${m.id}`, "PATCH", { ...edit, mode: "once" }))
      .status,
    409,
  );
  assert.equal(
    (
      await api(`/memberships/${m.id}`, "PATCH", {
        ...edit,
        mode: "once",
        confirmModeChange: true,
      })
    ).status,
    200,
  );
  assert.equal(
    (await api(path, "PUT", { date: "2026-12-03", quantity: 5 })).status,
    200,
  );
  assert.equal(
    (await api(path, "PUT", { date: "2026-12-01", quantity: 5 })).status,
    200,
  );
  m = store.read().memberships.find((m) => m.id === memberships[0])!;
  assert.equal(activityStats(board, m, "2026-12-04").percent, 75);
  assert.equal(
    (await api(path, "PUT", { date: "2026-12-02", quantity: 0 })).status,
    200,
  );
  assert.equal(
    store.read().memberships.find((m) => m.id === memberships[0])!.counts![
      "2026-12-02"
    ],
    undefined,
  );
  assert.equal(
    (
      await api(`/memberships/${m.id}`, "PATCH", {
        ...edit,
        mode: "repeating",
        schedule: { type: "custom", dates: ["2026-12-01"], days: [] },
        confirmModeChange: true,
      })
    ).status,
    200,
  );
  assert.equal(
    (await api(path, "PUT", { date: "2026-12-02", quantity: 5 })).status,
    400,
  );
});
