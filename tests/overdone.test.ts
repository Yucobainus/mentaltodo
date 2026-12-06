import assert from "node:assert/strict";
import test from "node:test";
import {
  activityStats,
  boardStats,
  boardTimeline,
  performanceAt,
  performanceOnDay,
  progressAt,
} from "../shared/stats.js";
import type { Board, BoardActivity, Repetition } from "../shared/types.js";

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
  boardId: board.id,
  activityId: "a",
  addedAt: board.startDate,
  schedule: { type: "daily", days: [], dates: [] },
  progress: {},
  ...extra,
});
const repeat = (
  id: string,
  date = "2026-12-01",
  mode: Repetition["mode"] = "repeating",
): Repetition => ({ id, date, mode, active: true });
const close = (actual: number, expected: number) =>
  assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} != ${expected}`);

test("twenty out of ten on one of ten days is ten percent clean and ten percent extra", () => {
  const m = member({
    tracking: "quantity",
    targetCount: 10,
    counts: { "2026-12-01": 20 },
  });
  const stats = activityStats(board, m, board.endDate);
  assert.equal(stats.percent, 10);
  assert.equal(stats.overdonePercent, 10);
  assert.equal(stats.totalPercent, 20);
  assert.equal(stats.completed, 1);
  assert.equal(stats.overdoneCompleted, 1);
  assert.equal(stats.missed, 8);
  assert.deepEqual(performanceAt(board, m, "2026-12-01"), {
    clean: 1,
    overdone: 1,
    total: 2,
  });
  assert.equal(performanceAt(board, m, "2026-12-02").clean, 0);
  assert.equal(boardStats(board, [m], board.endDate).percent, 10);
});

test("110 percent days remain visible for both time and quantity", () => {
  for (const m of [
    member({
      tracking: "quantity",
      targetCount: 10,
      counts: { "2026-12-01": 11 },
    }),
    member({
      tracking: "time",
      targetSeconds: 60,
      timeSessions: [
        {
          id: "s",
          source: "stopwatch",
          durations: [{ date: "2026-12-01", durationMs: 66_000 }],
        },
      ],
    }),
  ]) {
    const stats = activityStats(board, m, board.endDate);
    close(performanceAt(board, m, "2026-12-01").total, 1.1);
    close(stats.percent, 10);
    close(stats.overdonePercent, 1);
    close(stats.totalPercent, 11);
  }
});

test("overdoing a thirty percent subset never fills the seventy percent left unfinished", () => {
  const oneDay = { ...board, endDate: board.startDate };
  const memberships = Array.from({ length: 10 }, (_, index) =>
    member({
      id: String(index),
      tracking: "quantity",
      targetCount: 10,
      counts: index < 3 ? { "2026-12-01": 100 } : {},
    }),
  );
  const stats = boardStats(oneDay, memberships, oneDay.endDate);
  assert.equal(stats.percent, 30);
  assert.equal(stats.overdonePercent, 270);
  assert.equal(stats.totalPercent, 300);
});

test("checkbox repeats are a separate bonus and do not replace an undone primary checklist", () => {
  const m = member({
    progress: { "2026-12-01": { value: 0.5, completedSubtasks: ["step"] } },
    repetitions: [
      repeat("one"),
      repeat("two"),
      { ...repeat("inactive"), active: false },
      repeat("other-mode", "2026-12-01", "once"),
    ],
  });
  const stats = activityStats(board, m, board.endDate);
  assert.equal(stats.percent, 5);
  assert.equal(stats.overdonePercent, 20);
  assert.equal(stats.totalPercent, 25);
  assert.equal(progressAt(board, m, "2026-12-01")!.value, 2.5);
  assert.equal(performanceAt(board, m, "2026-12-01").clean, 0.5);
  m.progress = {};
  assert.equal(activityStats(board, m, board.endDate).percent, 0);
  assert.equal(activityStats(board, m, board.endDate).overdonePercent, 20);
});

test("nested groups preserve clean and extra shares independently without doubling board totals", () => {
  const count = member({
    tracking: "quantity",
    targetCount: 10,
    counts: { "2026-12-01": 30 },
  });
  const flag = member({ id: "flag" });
  const root = member({
    id: "root",
    tracking: "group",
    children: [
      count,
      member({ id: "inner", tracking: "group", children: [flag] }),
    ],
  });
  const stats = activityStats(board, root, board.endDate);
  assert.equal(stats.percent, 5);
  assert.equal(stats.overdonePercent, 10);
  assert.equal(stats.totalPercent, 15);
  assert.deepEqual(performanceAt(board, root, "2026-12-01"), {
    clean: 0.5,
    overdone: 1,
    total: 1.5,
  });
  assert.equal(boardStats(board, [root], board.endDate).percent, 5);
  assert.equal(boardStats(board, [root], board.endDate).overdonePercent, 10);
});

test("one-time goals cap the entire period, with extra work and repeats reported on their actual dates", () => {
  const m = member({
    mode: "once",
    tracking: "quantity",
    targetCount: 10,
    counts: { "2026-12-01": 5, "2026-12-02": 6 },
  });
  const stats = activityStats(board, m, board.endDate);
  close(stats.percent, 100);
  close(stats.overdonePercent, 10);
  close(stats.totalPercent, 110);
  const day = performanceOnDay(board, m, "2026-12-02");
  close(day.clean, 0.5);
  close(day.overdone, 0.1);
  const flag = member({
    mode: "once",
    onceProgress: {
      "2026-12-01": { value: 1, completedSubtasks: [] },
      "2026-12-04": { value: 0, completedSubtasks: [] },
    },
    repetitions: [
      repeat("first", "2026-12-02", "once"),
      repeat("second", "2026-12-03", "once"),
    ],
  });
  assert.equal(activityStats(board, flag, "2026-12-03").percent, 100);
  assert.equal(activityStats(board, flag, "2026-12-03").overdonePercent, 200);
  assert.equal(activityStats(board, flag, "2026-12-04").percent, 0);
  assert.equal(activityStats(board, flag, "2026-12-04").overdonePercent, 200);
});

test("chart series agree with current statistics at each date, including resets and unscheduled bonus", () => {
  const roots = [
    member({
      id: "count",
      tracking: "quantity",
      targetCount: 10,
      schedule: {
        type: "custom",
        dates: ["2026-12-01", "2026-12-02"],
        days: [],
      },
      counts: {
        "2026-11-30": 9999,
        "2026-12-01": 5,
        "2026-12-02": 12,
        "2026-12-03": 20,
        "2026-12-11": 9999,
      },
    }),
    member({
      id: "once",
      mode: "once",
      onceProgress: {
        "2026-12-01": { value: 1, completedSubtasks: [] },
        "2026-12-04": { value: 0, completedSubtasks: [] },
      },
      repetitions: [
        repeat("once-bonus", "2026-12-02", "once"),
        repeat("future", "2026-12-09", "once"),
      ],
    }),
  ];
  const timeline = boardTimeline(board, roots, "2026-12-06");
  assert.equal(timeline.length, 6);
  for (const point of timeline) {
    const stats = boardStats(board, roots, point.date);
    close(point.percent, stats.percent);
    close(point.overdonePercent, stats.overdonePercent);
    close(point.totalPercent, stats.totalPercent);
    close(point.totalPercent, point.percent + point.overdonePercent);
  }
  assert.deepEqual(boardTimeline(board, roots, "2026-11-30"), []);
});

test("time is summed in native units before division so many short sessions produce no phantom surplus", () => {
  const m = member({
    mode: "once",
    tracking: "time",
    targetSeconds: 60,
    timeSessions: Array.from({ length: 60 }, (_, i) => ({
      id: String(i),
      source: "stopwatch",
      durations: [{ date: "2026-12-01", durationMs: 1000 }],
    })),
  });
  const stats = activityStats(board, m, board.endDate);
  assert.equal(stats.percent, 100);
  assert.equal(stats.overdonePercent, 0);
});
