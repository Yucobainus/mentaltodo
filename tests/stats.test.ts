import assert from "node:assert/strict";
import test from "node:test";
import {
  activityStats,
  addDays,
  boardStats,
  isPlanned,
  plannedDates,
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
