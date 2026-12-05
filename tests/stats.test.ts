import assert from "node:assert/strict";
import test from "node:test";
import {
  activityStats,
  addDays,
  boardStats,
  canEditProgress,
  isPlanned,
  plannedDates,
  progressAt,
  progressOnDay,
} from "../shared/stats.js";
import type { Board, BoardActivity, Schedule } from "../shared/types.js";

const board: Board = {
  id: "board",
  title: "Период",
  description: "",
  startDate: "2026-12-01",
  endDate: "2026-12-10",
  color: "#31866c",
};
const daily: Schedule = { type: "daily", days: [], dates: [] };
const membership = (overrides: Partial<BoardActivity> = {}): BoardActivity => ({
  id: "member",
  activityId: "activity",
  boardId: board.id,
  addedAt: board.startDate,
  schedule: daily,
  progress: {},
  ...overrides,
});

test("late additions only count planned days from the day they were added", () => {
  const member = membership({
    addedAt: "2026-12-06",
    progress: { "2026-12-06": { value: 1, completedSubtasks: [] } },
  });
  const stats = activityStats(board, member, "2026-12-06");
  assert.equal(stats.planned, 5);
  assert.equal(stats.percent, 20);
  assert.equal(isPlanned(board, member, "2026-12-05"), false);
});
test("partial completion is weighted and zero-plan activities do not dilute the board average", () => {
  const first = membership({
    progress: { "2026-12-01": { value: 0.5, completedSubtasks: ["step"] } },
  });
  const second = membership({
    id: "second",
    addedAt: "2026-12-06",
    progress: { "2026-12-06": { value: 1, completedSubtasks: [] } },
  });
  const never = membership({
    id: "never",
    schedule: { type: "custom", dates: ["2027-01-01"], days: [] },
  });
  assert.equal(activityStats(board, first, "2026-12-06").percent, 5);
  assert.equal(
    boardStats(board, [first, second, never], "2026-12-06").percent,
    12.5,
  );
});
test("weekly streaks follow planned occurrences and an unfinished today does not break yesterday’s streak", () => {
  const member = membership({
    schedule: { type: "weekly", days: [2, 4], dates: [] },
    progress: {
      "2026-12-01": { value: 1, completedSubtasks: [] },
      "2026-12-03": { value: 1, completedSubtasks: [] },
    },
  });
  assert.deepEqual(plannedDates(board, member), [
    "2026-12-01",
    "2026-12-03",
    "2026-12-08",
    "2026-12-10",
  ]);
  assert.equal(activityStats(board, member, "2026-12-08").currentStreak, 2);
  assert.equal(activityStats(board, member, "2026-12-09").currentStreak, 0);
  assert.equal(activityStats(board, member, "2026-12-09").bestStreak, 2);
});
test("monthly schedules ignore nonexistent dates, custom dates are filtered to the board, and date math crosses years", () => {
  const february = { ...board, startDate: "2028-02-01", endDate: "2028-02-29" };
  assert.deepEqual(
    plannedDates(
      february,
      membership({
        addedAt: february.startDate,
        schedule: { type: "monthly", days: [29, 30, 31], dates: [] },
      }),
    ),
    ["2028-02-29"],
  );
  assert.deepEqual(
    plannedDates(
      board,
      membership({
        schedule: {
          type: "custom",
          days: [],
          dates: ["2026-11-30", "2026-12-03", "2026-12-20"],
        },
      }),
    ),
    ["2026-12-03"],
  );
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
});
test("future progress and records outside the period never inflate results", () => {
  const member = membership({
    progress: {
      "2026-11-30": { value: 1, completedSubtasks: [] },
      "2026-12-02": { value: 1, completedSubtasks: [] },
      "2026-12-10": { value: 1, completedSubtasks: [] },
    },
  });
  assert.equal(activityStats(board, member, "2026-12-04").completed, 1);
  assert.equal(activityStats(board, member, "2026-12-04").percent, 10);
});

test("one-time checklists carry snapshots across days and count as one planned completion", () => {
  const member = membership({
    mode: "once",
    onceProgress: {
      "2026-12-02": { value: 0.5, completedSubtasks: ["floor"] },
      "2026-12-04": { value: 1, completedSubtasks: ["floor", "vacuum"] },
    },
  });
  assert.equal(progressAt(board, member, "2026-12-01"), undefined);
  assert.equal(progressAt(board, member, "2026-12-03")!.value, 0.5);
  assert.equal(progressAt(board, member, "2026-12-08")!.value, 1);
  assert.equal(activityStats(board, member, "2026-12-03").percent, 50);
  assert.deepEqual(plannedDates(board, member), [board.startDate]);
  const stats = activityStats(board, member, "2026-12-08");
  assert.equal(stats.planned, 1);
  assert.equal(stats.completed, 1);
  assert.equal(stats.percent, 100);
  assert.equal(stats.bestStreak, 0);
  assert.equal(stats.currentStreak, 0);
  assert.equal(isPlanned(board, member, "2026-12-03"), true);
  assert.equal(isPlanned(board, member, "2026-12-04"), true);
  assert.equal(isPlanned(board, member, "2026-12-05"), false);
  assert.equal(canEditProgress(board, member, "2026-12-03"), false);
  assert.equal(canEditProgress(board, member, "2026-12-05"), true);
});

test("one-time resets remain explicit and the heatmap counts changes rather than carried progress", () => {
  const member = membership({
    mode: "once",
    onceProgress: {
      "2026-12-01": { value: 0.5, completedSubtasks: ["first"] },
      "2026-12-03": { value: 1, completedSubtasks: ["first", "second"] },
      "2026-12-05": { value: 0, completedSubtasks: [] },
    },
  });
  assert.equal(progressOnDay(board, member, "2026-12-01"), 0.5);
  assert.equal(progressOnDay(board, member, "2026-12-02"), 0);
  assert.equal(progressOnDay(board, member, "2026-12-03"), 0.5);
  assert.equal(progressOnDay(board, member, "2026-12-04"), 0);
  assert.equal(progressOnDay(board, member, "2026-12-05"), 0);
  assert.equal(progressAt(board, member, "2026-12-06")!.value, 0);
  assert.equal(isPlanned(board, member, "2026-12-05"), true);
  assert.equal(isPlanned(board, member, "2026-12-06"), true);
  assert.equal(activityStats(board, member, "2026-12-06").percent, 0);
});

test("one-time bounds, future snapshots, and missed work respect the board period", () => {
  const member = membership({
    mode: "once",
    addedAt: "2026-12-03",
    onceProgress: {
      "2026-12-02": { value: 1, completedSubtasks: [] },
      "2026-12-04": { value: 0.5, completedSubtasks: ["step"] },
      "2026-12-10": { value: 1, completedSubtasks: ["step", "next"] },
      "2026-12-11": { value: 0, completedSubtasks: [] },
    },
  });
  assert.equal(activityStats(board, member, "2026-12-02").completed, 0);
  assert.equal(activityStats(board, member, "2026-12-02").expectedPercent, 0);
  assert.equal(activityStats(board, member, "2026-12-05").percent, 50);
  assert.equal(activityStats(board, member, "2026-12-05").missed, 0);
  assert.equal(activityStats(board, member, "2026-12-12").percent, 100);
  assert.equal(isPlanned(board, member, "2026-12-02"), false);
  assert.equal(canEditProgress(board, member, "2026-12-11"), false);
  const incomplete = membership({
    mode: "once",
    onceProgress: { "2026-12-03": { value: 0.5, completedSubtasks: ["step"] } },
  });
  assert.equal(activityStats(board, incomplete, "2026-12-11").missed, 0.5);
});

test("mixing repeated and one-time activities does not multiply the one-time target", () => {
  const repeated = membership({
    id: "daily",
    progress: { "2026-12-01": { value: 1, completedSubtasks: [] } },
  });
  const once = membership({
    id: "once",
    mode: "once",
    onceProgress: { "2026-12-01": { value: 1, completedSubtasks: [] } },
  });
  const stats = boardStats(board, [repeated, once], "2026-12-06");
  assert.equal(stats.planned, 11);
  assert.equal(stats.completed, 2);
  assert.equal(stats.percent, 55);
  assert.equal(stats.bestStreak, 1);
  assert.equal(progressAt(board, repeated, "2026-12-02"), undefined);
});
