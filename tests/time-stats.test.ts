import assert from "node:assert/strict";
import test from "node:test";
import {
  activityStats,
  boardStats,
  isPlanned,
  progressAt,
  progressOnDay,
} from "../shared/stats.js";
import type { Board, BoardActivity } from "../shared/types.js";
const board: Board = {
  id: "b",
  title: "10 дней",
  description: "",
  color: "#31866c",
  startDate: "2026-12-01",
  endDate: "2026-12-10",
};
const member = (extra: Partial<BoardActivity> = {}): BoardActivity => ({
  id: "m",
  boardId: "b",
  activityId: "reading",
  addedAt: board.startDate,
  schedule: { type: "daily", days: [], dates: [] },
  progress: {},
  tracking: "time",
  targetSeconds: 3600,
  timeSessions: [],
  ...extra,
});
const session = (date: string, durationMs: number) => ({
  id: date,
  source: "stopwatch" as const,
  durations: [{ date, durationMs }],
});

test("half an hour for ten planned days produces exactly five hours and 50 percent", () => {
  const m = member({
    timeSessions: Array.from({ length: 10 }, (_, i) =>
      session(`2026-12-${String(i + 1).padStart(2, "0")}`, 30 * 60_000),
    ),
  });
  const stats = activityStats(board, m, "2026-12-10");
  assert.equal(stats.trackedMs, 5 * 3600_000);
  assert.equal(stats.targetMs, 10 * 3600_000);
  assert.equal(stats.percent, 50);
  assert.equal(stats.completed, 5);
  assert.equal(stats.bestStreak, 0);
  assert.equal(boardStats(board, [m], "2026-12-10").percent, 50);
});

test("small sessions and work beyond a daily target all contribute to the total", () => {
  const m = member({
    timeSessions: [
      session("2026-12-01", 3 * 3600_000),
      { ...session("2026-12-01", 250), id: "tiny" },
    ],
  });
  const stats = activityStats(board, m, "2026-12-02");
  assert.equal(stats.trackedMs, 3 * 3600_000 + 250);
  assert.equal(stats.percent, 10);
  assert.ok(stats.overdonePercent > 20);
  assert.ok(stats.totalPercent > 30);
  assert.ok(progressAt(board, m, "2026-12-01")!.value > 3);
  assert.equal(stats.missed, 0);
  const over = activityStats(
    board,
    member({ timeSessions: [session("2026-12-01", 12 * 3600_000)] }),
    "2026-12-10",
  );
  assert.equal(over.percent, 10);
  assert.equal(over.overdonePercent, 110);
  assert.equal(over.totalPercent, 120);
  assert.equal(over.trackedMs, 12 * 3600_000);
});

test("unscheduled work contributes while out-of-period and future records do not", () => {
  const m = member({
    schedule: { type: "weekly", days: [2], dates: [] },
    timeSessions: [
      session("2026-11-30", 999_999),
      session("2026-12-05", 3600_000),
      session("2026-12-11", 999_999),
    ],
  });
  assert.equal(isPlanned(board, m, "2026-12-05"), false);
  assert.equal(activityStats(board, m, "2026-12-04").trackedMs, 0);
  const stats = activityStats(board, m, "2026-12-10");
  assert.equal(stats.planned, 2);
  assert.equal(stats.percent, 0);
  assert.equal(stats.overdonePercent, 50);
  assert.equal(stats.totalPercent, 50);
  assert.equal(progressOnDay(board, m, "2026-12-05"), 1);
});

test("one-time time goals accumulate without daily repetition or streaks", () => {
  const m = member({
    mode: "once",
    timeSessions: [
      session("2026-12-01", 30 * 60_000),
      session("2026-12-02", 30 * 60_000),
    ],
  });
  assert.equal(progressAt(board, m, "2026-12-01")!.value, 0.5);
  assert.equal(progressAt(board, m, "2026-12-03")!.value, 1);
  assert.equal(isPlanned(board, m, "2026-12-02"), true);
  assert.equal(isPlanned(board, m, "2026-12-03"), false);
  assert.equal(progressOnDay(board, m, "2026-12-03"), 0);
  const stats = activityStats(board, m, "2026-12-03");
  assert.equal(stats.targetMs, 3600_000);
  assert.equal(stats.percent, 100);
  assert.equal(stats.bestStreak, 0);
});
