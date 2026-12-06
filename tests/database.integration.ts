import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { authAccess, createAuth } from "../server/auth.js";
import { createApp } from "../server/app.js";
import { readConfig } from "../server/config.js";
import { createPool } from "../server/database.js";
import { PostgresStore } from "../server/postgres-store.js";
import { progressAt } from "../shared/stats.js";
import type { Bootstrap } from "../shared/types.js";

test("real PostgreSQL authentication, sessions, isolation, and concurrent writes", async (t) => {
  const config = readConfig();
  assert.equal(
    process.env.NEON_BRANCH,
    "development",
    "Database tests require NEON_BRANCH=development in a gitignored .env.",
  );
  const pool = createPool(config.DATABASE_URL);
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const localConfig = {
    ...config,
    origin,
    allowedOrigins: [origin],
    production: false,
  };
  const auth = createAuth(pool, localConfig);
  server.on(
    "request",
    createApp(
      (ownerId) => new PostgresStore(pool, ownerId),
      authAccess(auth),
      localConfig,
    ),
  );
  const suffix = randomBytes(10).toString("hex");
  const emailA = `qa-a-${suffix}@example.invalid`;
  const emailB = `qa-b-${suffix}@example.invalid`;
  const password = randomBytes(30).toString("base64url");
  let cookieA = "",
    cookieB = "",
    userA = "",
    boardId = "",
    onceMembershipId = "",
    timedMembershipId = "",
    quantityMembershipId = "";
  const board = {
    title: "Private integration board",
    description: "",
    startDate: "2026-12-01",
    endDate: "2026-12-31",
    color: "#31866c",
  };
  const call = (path: string, method = "GET", body?: unknown, cookie = "") =>
    fetch(`${origin}/api${path}`, {
      method,
      headers: {
        Origin: origin,
        ...(cookie ? { Cookie: cookie } : {}),
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const cookie = (response: Response) =>
    response.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");
  try {
    await t.test("protected routes deny anonymous requests", async () => {
      assert.equal((await call("/bootstrap")).status, 401);
      assert.equal((await call("/boards", "POST", board)).status, 401);
    });
    await t.test(
      "signup validates passwords and issues an HttpOnly session cookie",
      async () => {
        assert.equal(
          (
            await call("/auth/sign-up/email", "POST", {
              name: "QA A",
              email: emailA,
              password: "short",
            })
          ).status,
          400,
        );
        const response = await call("/auth/sign-up/email", "POST", {
          name: "QA A",
          email: emailA,
          password,
        });
        assert.equal(response.status, 200);
        assert.ok(
          response.headers
            .getSetCookie()
            .some(
              (value) => /HttpOnly/i.test(value) && /SameSite=Lax/i.test(value),
            ),
        );
        cookieA = cookie(response);
        userA = (await response.json()).user.id;
        assert.ok(userA);
        const stored = await pool.query<{ password: string }>(
          'SELECT password FROM account WHERE "userId" = $1',
          [userA],
        );
        assert.equal(stored.rows.length, 1);
        assert.ok(
          stored.rows.every(
            (row) => row.password.length > 50 && row.password !== password,
          ),
        );
      },
    );
    await t.test(
      "first user receives a private empty workspace and persistent boards",
      async () => {
        const first = (await (
          await call("/bootstrap", "GET", undefined, cookieA)
        ).json()) as Bootstrap;
        assert.equal(first.data.boards.length, 0);
        const created = await call("/boards", "POST", board, cookieA);
        assert.equal(created.status, 201);
        boardId = ((await created.json()) as Bootstrap).data.boards[0].id;
      },
    );
    await t.test(
      "another user cannot read or change the first user’s board",
      async () => {
        const response = await call("/auth/sign-up/email", "POST", {
          name: "QA B",
          email: emailB,
          password,
        });
        assert.equal(response.status, 200);
        cookieB = cookie(response);
        const own = (await (
          await call("/bootstrap", "GET", undefined, cookieB)
        ).json()) as Bootstrap;
        assert.equal(own.data.boards.length, 0);
        assert.equal(
          (
            await call(
              `/boards/${boardId}`,
              "PATCH",
              { ...board, title: "Unauthorized change" },
              cookieB,
            )
          ).status,
          404,
        );
        const original = (await (
          await call("/bootstrap", "GET", undefined, cookieA)
        ).json()) as Bootstrap;
        assert.equal(original.data.boards[0].title, board.title);
      },
    );
    await t.test("transactions preserve concurrent writes", async () => {
      const responses = await Promise.all(
        ["One", "Two"].map((title) =>
          call("/boards", "POST", { ...board, title }, cookieA),
        ),
      );
      assert.ok(responses.every((response) => response.status === 201));
      const result = (await (
        await call("/bootstrap", "GET", undefined, cookieA)
      ).json()) as Bootstrap;
      assert.equal(result.data.boards.length, 3);
      const other = (await (
        await call("/bootstrap", "GET", undefined, cookieB)
      ).json()) as Bootstrap;
      assert.equal(other.data.boards.length, 0);
    });
    await t.test(
      "invalid credentials and cross-origin writes are rejected",
      async () => {
        const wrong = await call("/auth/sign-in/email", "POST", {
          email: emailA,
          password: randomBytes(24).toString("hex"),
        });
        assert.equal(wrong.status, 401);
        assert.equal((await wrong.json()).code, "INVALID_EMAIL_OR_PASSWORD");
        const crossOrigin = await fetch(`${origin}/api/boards`, {
          method: "POST",
          headers: {
            Origin: "https://other.example",
            Cookie: cookieA,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(board),
        });
        assert.equal(crossOrigin.status, 403);
      },
    );
    await t.test(
      "logout revokes the existing cookie and login restores persisted data",
      async () => {
        assert.equal(
          (await call("/auth/sign-out", "POST", {}, cookieA)).status,
          200,
        );
        assert.equal(
          (await call("/bootstrap", "GET", undefined, cookieA)).status,
          401,
        );
        const response = await call("/auth/sign-in/email", "POST", {
          email: emailA,
          password,
        });
        assert.equal(response.status, 200);
        cookieA = cookie(response);
        const restored = (await (
          await call("/bootstrap", "GET", undefined, cookieA)
        ).json()) as Bootstrap;
        assert.equal(restored.data.boards.length, 3);
      },
    );
    await t.test(
      "one-time checklist history persists in PostgreSQL and remains private",
      async () => {
        const created = await call(
          "/activities",
          "POST",
          {
            title: "One-time QA checklist",
            category: "Личное",
            icon: "leaf",
            kind: "composite",
            subtasks: [{ title: "First step" }, { title: "Second step" }],
          },
          cookieA,
        );
        assert.equal(created.status, 201);
        const activity = (
          (await created.json()) as Bootstrap
        ).data.activities.at(-1)!;
        const attached = await call(
          `/boards/${boardId}/activities`,
          "POST",
          {
            activityId: activity.id,
            addedAt: "2026-12-01",
            schedule: { type: "daily", days: [], dates: [] },
            mode: "once",
          },
          cookieA,
        );
        assert.equal(attached.status, 201);
        onceMembershipId = (
          (await attached.json()) as Bootstrap
        ).data.memberships.at(-1)!.id;
        assert.equal(
          (
            await call(
              `/memberships/${onceMembershipId}/progress`,
              "PUT",
              {
                date: "2026-12-02",
                completedSubtasks: [activity.subtasks[0].id],
              },
              cookieA,
            )
          ).status,
          200,
        );
        assert.equal(
          (
            await call(
              `/memberships/${onceMembershipId}/progress`,
              "PUT",
              { date: "2026-12-03", done: true },
              cookieA,
            )
          ).status,
          200,
        );
        assert.equal(
          (
            await call(
              `/memberships/${onceMembershipId}/progress`,
              "PUT",
              { date: "2026-12-04", done: false },
              cookieB,
            )
          ).status,
          404,
        );
        assert.equal(
          (
            await call(
              `/memberships/${onceMembershipId}`,
              "PATCH",
              {
                mode: "repeating",
                addedAt: "2026-12-01",
                schedule: { type: "daily", days: [], dates: [] },
                confirmModeChange: true,
              },
              cookieB,
            )
          ).status,
          404,
        );
      },
    );
    await t.test(
      "time sessions persist with idempotent concurrent saves and ownership checks",
      async () => {
        const created = await call(
          "/activities",
          "POST",
          {
            title: "Timed QA",
            category: "Личное",
            icon: "book",
            kind: "timed",
            targetSeconds: 3600,
          },
          cookieA,
        );
        assert.equal(created.status, 201);
        const activity = (
          (await created.json()) as Bootstrap
        ).data.activities.at(-1)!;
        const attached = await call(
          `/boards/${boardId}/activities`,
          "POST",
          {
            activityId: activity.id,
            addedAt: "2026-12-01",
            schedule: { type: "daily", days: [], dates: [] },
          },
          cookieA,
        );
        assert.equal(attached.status, 201);
        timedMembershipId = (
          (await attached.json()) as Bootstrap
        ).data.memberships.at(-1)!.id;
        const body = {
          id: randomUUID(),
          source: "pomodoro",
          durations: [{ date: "2026-12-02", durationMs: 1500_000 }],
        };
        const responses = await Promise.all(
          Array.from({ length: 3 }, () =>
            call(
              `/memberships/${timedMembershipId}/time-sessions`,
              "POST",
              body,
              cookieA,
            ),
          ),
        );
        assert.equal(
          responses.filter((response) => response.status === 201).length,
          1,
        );
        assert.ok(
          responses.every((response) => [200, 201].includes(response.status)),
        );
        assert.equal(
          (
            await call(
              `/memberships/${timedMembershipId}/time-sessions`,
              "POST",
              { ...body, id: randomUUID() },
              cookieB,
            )
          ).status,
          404,
        );
      },
    );
    await t.test(
      "quantities persist across concurrent daily writes and enforce ownership",
      async () => {
        const created = await call(
          "/activities",
          "POST",
          {
            title: "Count QA",
            category: "Здоровье",
            icon: "movement",
            kind: "quantity",
            targetCount: 10,
          },
          cookieA,
        );
        assert.equal(created.status, 201);
        const activity = (
          (await created.json()) as Bootstrap
        ).data.activities.at(-1)!;
        const attached = await call(
          `/boards/${boardId}/activities`,
          "POST",
          {
            activityId: activity.id,
            addedAt: "2026-12-01",
            schedule: { type: "daily", days: [], dates: [] },
          },
          cookieA,
        );
        assert.equal(attached.status, 201);
        quantityMembershipId = (
          (await attached.json()) as Bootstrap
        ).data.memberships.at(-1)!.id;
        const path = `/memberships/${quantityMembershipId}/progress`;
        const responses = await Promise.all(
          ["2026-12-02", "2026-12-03"].map((date) =>
            call(path, "PUT", { date, quantity: 5 }, cookieA),
          ),
        );
        assert.ok(responses.every((r) => r.status === 200));
        assert.equal(
          (
            await call(
              path,
              "PUT",
              { date: "2026-12-02", quantity: 999 },
              cookieB,
            )
          ).status,
          404,
        );
        assert.equal(
          (
            await call(
              `/memberships/${quantityMembershipId}`,
              "PATCH",
              {
                addedAt: "2026-12-01",
                schedule: { type: "daily", days: [], dates: [] },
                targetCount: 20,
              },
              cookieA,
            )
          ).status,
          200,
        );
      },
    );
    await t.test(
      "sessions and data survive recreation of the auth instance and database pool",
      async () => {
        const reopenedPool = createPool(config.DATABASE_URL);
        try {
          const reopened = authAccess(createAuth(reopenedPool, localConfig));
          const user = await reopened.getUser({ cookie: cookieA });
          assert.equal(user?.id, userA);
          const restored = await new PostgresStore(reopenedPool, userA).read();
          assert.equal(restored.boards.length, 3);
          const checklist = restored.memberships.find(
            (m) => m.id === onceMembershipId,
          )!;
          const checklistBoard = restored.boards.find(
            (b) => b.id === checklist.boardId,
          )!;
          assert.equal(
            progressAt(checklistBoard, checklist, "2026-12-04")!.value,
            1,
          );
          assert.equal(checklist.onceProgress!["2026-12-02"].value, 0.5);
          assert.deepEqual(checklist.progress, {});
          const timed = restored.memberships.find(
            (m) => m.id === timedMembershipId,
          )!;
          assert.equal(timed.timeSessions!.length, 1);
          const quantity = restored.memberships.find(
            (m) => m.id === quantityMembershipId,
          )!;
          assert.equal(quantity.tracking, "quantity");
          assert.equal(quantity.targetCount, 20);
          assert.deepEqual(quantity.counts, {
            "2026-12-02": 5,
            "2026-12-03": 5,
          });
          assert.equal(
            timed.timeSessions![0].durations[0].durationMs,
            1500_000,
          );
        } finally {
          await reopenedPool.end();
        }
      },
    );
    await t.test(
      "deletions cascade atomically, remain private, and persist after reconnecting",
      async () => {
        const before = (
          (await (
            await call("/bootstrap", "GET", undefined, cookieA)
          ).json()) as Bootstrap
        ).data;
        const created = await call(
          "/activities",
          "POST",
          {
            title: "Deletion QA",
            category: "Личное",
            icon: "leaf",
            kind: "quantity",
            targetCount: 10,
          },
          cookieA,
        );
        assert.equal(created.status, 201);
        const activity = (
          (await created.json()) as Bootstrap
        ).data.activities.at(-1)!;
        const boards: string[] = [],
          memberships: string[] = [];
        const schedule = { type: "daily", days: [], dates: [] };
        for (const quantity of [5, 7]) {
          const newBoard = await call(
            "/boards",
            "POST",
            { ...board, title: "Deletion QA board" },
            cookieA,
          );
          assert.equal(newBoard.status, 201);
          const id = ((await newBoard.json()) as Bootstrap).data.boards.at(
            -1,
          )!.id;
          boards.push(id);
          const attached = await call(
            `/boards/${id}/activities`,
            "POST",
            { activityId: activity.id, addedAt: "2026-12-01", schedule },
            cookieA,
          );
          assert.equal(attached.status, 201);
          const membership = (
            (await attached.json()) as Bootstrap
          ).data.memberships.at(-1)!;
          memberships.push(membership.id);
          assert.equal(
            (
              await call(
                `/memberships/${membership.id}/progress`,
                "PUT",
                { date: "2026-12-02", quantity },
                cookieA,
              )
            ).status,
            200,
          );
        }
        for (const path of [
          `/boards/${boards[0]}`,
          `/activities/${activity.id}`,
          `/memberships/${memberships[0]}`,
        ])
          assert.equal(
            (await call(path, "DELETE", undefined, cookieB)).status,
            404,
          );
        assert.equal(
          (
            await call(
              `/memberships/${memberships[0]}`,
              "DELETE",
              undefined,
              cookieA,
            )
          ).status,
          200,
        );
        let data = (
          (await (
            await call("/bootstrap", "GET", undefined, cookieA)
          ).json()) as Bootstrap
        ).data;
        assert.equal(
          data.memberships.find((m) => m.id === memberships[1])!.counts![
            "2026-12-02"
          ],
          7,
        );
        assert.ok(data.activities.some((a) => a.id === activity.id));
        assert.equal(
          (
            await call(
              `/boards/${boards[0]}/activities`,
              "POST",
              { activityId: activity.id, addedAt: "2026-12-01", schedule },
              cookieA,
            )
          ).status,
          201,
        );
        assert.equal(
          (await call(`/boards/${boards[0]}`, "DELETE", undefined, cookieA))
            .status,
          200,
        );
        data = (
          (await (
            await call("/bootstrap", "GET", undefined, cookieA)
          ).json()) as Bootstrap
        ).data;
        assert.ok(data.memberships.every((m) => m.boardId !== boards[0]));
        assert.ok(data.activities.some((a) => a.id === activity.id));
        assert.equal(
          data.memberships.find((m) => m.id === memberships[1])!.counts![
            "2026-12-02"
          ],
          7,
        );
        assert.equal(
          (
            await call(
              `/activities/${activity.id}`,
              "DELETE",
              undefined,
              cookieA,
            )
          ).status,
          200,
        );
        assert.equal(
          (
            await call(
              `/activities/${activity.id}`,
              "DELETE",
              undefined,
              cookieA,
            )
          ).status,
          404,
        );
        data = (
          (await (
            await call("/bootstrap", "GET", undefined, cookieA)
          ).json()) as Bootstrap
        ).data;
        assert.ok(data.memberships.every((m) => m.activityId !== activity.id));
        assert.ok(data.boards.some((b) => b.id === boards[1]));
        assert.equal(
          (await call(`/boards/${boards[1]}`, "DELETE", undefined, cookieA))
            .status,
          200,
        );
        const reopenedPool = createPool(config.DATABASE_URL);
        try {
          assert.deepEqual(
            await new PostgresStore(reopenedPool, userA).read(),
            before,
          );
        } finally {
          await reopenedPool.end();
        }
      },
    );
    await t.test(
      "nested mixed activities preserve concurrent child history and ownership in PostgreSQL",
      async () => {
        const created = await call(
          "/activities",
          "POST",
          {
            title: "Sport QA",
            kind: "group",
            category: "Здоровье",
            icon: "movement",
            children: [
              { title: "Pushups", kind: "quantity", targetCount: 10 },
              {
                title: "Cardio",
                kind: "group",
                children: [
                  { title: "Run", kind: "timed", targetSeconds: 60 },
                  { title: "Stretch", kind: "simple" },
                ],
              },
            ],
          },
          cookieA,
        );
        assert.equal(created.status, 201);
        const activity = (
          (await created.json()) as Bootstrap
        ).data.activities.at(-1)!;
        const attached = await call(
          `/boards/${boardId}/activities`,
          "POST",
          {
            activityId: activity.id,
            addedAt: "2026-12-01",
            schedule: { type: "daily", days: [], dates: [] },
          },
          cookieA,
        );
        assert.equal(attached.status, 201);
        const root = ((await attached.json()) as Bootstrap).data.memberships.at(
          -1,
        )!;
        const quantity = root.children![0],
          timed = root.children![1].children![0],
          simple = root.children![1].children![1];
        const session = {
          id: randomUUID(),
          source: "stopwatch",
          durations: [{ date: "2026-12-02", durationMs: 30_000 }],
        };
        const responses = await Promise.all([
          call(
            `/memberships/${quantity.id}/progress`,
            "PUT",
            { date: "2026-12-02", quantity: 5 },
            cookieA,
          ),
          call(
            `/memberships/${timed.id}/time-sessions`,
            "POST",
            session,
            cookieA,
          ),
          call(
            `/memberships/${simple.id}/progress`,
            "PUT",
            { date: "2026-12-02", done: true },
            cookieA,
          ),
        ]);
        assert.ok(responses.every((r) => r.ok));
        assert.equal(
          (
            await call(
              `/memberships/${timed.id}/time-sessions`,
              "POST",
              session,
              cookieA,
            )
          ).status,
          200,
        );
        assert.equal(
          (
            await call(
              `/memberships/${quantity.id}/progress`,
              "PUT",
              { date: "2026-12-02", quantity: 999 },
              cookieB,
            )
          ).status,
          404,
        );
        assert.equal(
          (
            await call(
              `/activities/${activity.id}`,
              "PATCH",
              { ...activity, title: "Sport renamed" },
              cookieA,
            )
          ).status,
          200,
        );
        assert.equal(
          (
            await call(
              `/memberships/${root.id}`,
              "PATCH",
              {
                addedAt: "2026-12-01",
                schedule: { type: "daily", days: [], dates: [] },
                childTargets: [
                  { activityId: quantity.activityId, targetCount: 20 },
                ],
              },
              cookieA,
            )
          ).status,
          200,
        );
        const reopenedPool = createPool(config.DATABASE_URL);
        try {
          const restored = await new PostgresStore(reopenedPool, userA).read();
          const saved = restored.memberships.find((m) => m.id === root.id)!;
          assert.equal(saved.children![0].id, quantity.id);
          assert.equal(saved.children![0].targetCount, 20);
          assert.equal(saved.children![0].counts!["2026-12-02"], 5);
          assert.equal(saved.children![1].children![0].timeSessions!.length, 1);
          assert.equal(
            saved.children![1].children![0].timeSessions![0].durations[0]
              .durationMs,
            30_000,
          );
          assert.equal(
            saved.children![1].children![1].progress["2026-12-02"].value,
            1,
          );
          const board = restored.boards.find((b) => b.id === saved.boardId)!;
          assert.equal(progressAt(board, saved, "2026-12-02")!.value, 0.5);
        } finally {
          await reopenedPool.end();
        }
      },
    );
    await t.test(
      "repeat events remain idempotent and undoable across concurrent PostgreSQL writes and reconnection",
      async () => {
        const created = await call(
          "/activities",
          "POST",
          {
            title: "Overdone QA",
            category: "Личное",
            icon: "leaf",
            kind: "simple",
          },
          cookieA,
        );
        assert.equal(created.status, 201);
        const activity = (
          (await created.json()) as Bootstrap
        ).data.activities.at(-1)!;
        const attached = await call(
          `/boards/${boardId}/activities`,
          "POST",
          {
            activityId: activity.id,
            addedAt: "2026-12-01",
            schedule: { type: "daily", days: [], dates: [] },
          },
          cookieA,
        );
        const membership = (
          (await attached.json()) as Bootstrap
        ).data.memberships.at(-1)!;
        assert.equal(
          (
            await call(
              `/memberships/${membership.id}/progress`,
              "PUT",
              { date: "2026-12-02", done: true },
              cookieA,
            )
          ).status,
          200,
        );
        const event = randomUUID(),
          path = `/memberships/${membership.id}/repetitions/${event}`,
          input = { date: "2026-12-02", done: true };
        const responses = await Promise.all(
          Array.from({ length: 3 }, () => call(path, "PUT", input, cookieA)),
        );
        assert.equal(responses.filter((r) => r.status === 201).length, 1);
        assert.ok(responses.every((r) => r.ok));
        assert.equal((await call(path, "PUT", input, cookieB)).status, 404);
        assert.equal(
          (await call(path, "PUT", { ...input, done: false }, cookieA)).status,
          200,
        );
        assert.equal(
          (
            await call(
              `/memberships/${membership.id}/repetitions/${randomUUID()}`,
              "PUT",
              input,
              cookieA,
            )
          ).status,
          201,
        );
        const reopenedPool = createPool(config.DATABASE_URL);
        try {
          const restored = await new PostgresStore(reopenedPool, userA).read();
          const saved = restored.memberships.find(
            (m) => m.id === membership.id,
          )!;
          assert.equal(saved.progress["2026-12-02"].value, 1);
          assert.equal(saved.repetitions!.length, 2);
          assert.equal(saved.repetitions!.filter((e) => e.active).length, 1);
          assert.equal(
            saved.repetitions!.find((e) => e.id === event)!.active,
            false,
          );
        } finally {
          await reopenedPool.end();
        }
      },
    );
  } finally {
    server.closeAllConnections();
    await new Promise<void>((done, reject) =>
      server.close((error) => (error ? reject(error) : done())),
    );
    await pool.end();
  }
});
