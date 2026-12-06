import assert from "node:assert/strict";
import test from "node:test";
import {
  activityStats,
  boardStats,
  canEditProgress,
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
  activityId: "pushups",
  addedAt: board.startDate,
  schedule: { type: "daily", days: [], dates: [] },
  progress: {},
  tracking: "quantity",
  targetCount: 10,
  counts: {},
  ...extra,
});

test("quantity contributions cap the clean daily result and retain all surplus separately", () => {
  for (const [count, percent, extra] of [
    [5, 5, 0],
    [10, 10, 0],
    [100, 10, 90],
    [150, 10, 140],
  ]) {
    const m = member({ counts: { "2026-12-01": count } });
    const result = activityStats(board, m, board.endDate);
    assert.equal(result.percent, percent);
    assert.equal(result.overdonePercent, extra);
    assert.equal(result.totalPercent, percent + extra);
    assert.equal(result.counted, count);
    assert.equal(result.targetCount, 100);
    assert.equal(boardStats(board, [m], board.endDate).percent, percent);
  }
  const m = member({
    counts: Object.fromEntries(
      Array.from({ length: 10 }, (_, i) => [
        `2026-12-${String(i + 1).padStart(2, "0")}`,
        5,
      ]),
    ),
  });
  assert.equal(activityStats(board, m, board.endDate).percent, 50);
  assert.equal(progressAt(board, m, "2026-12-01")?.value, 0.5);
  assert.equal(progressOnDay(board, m, "2026-12-01"), 0.5);
});

test("goals follow schedule and start date; saved quantities survive goal and schedule changes", () => {
  const m = member({
    addedAt: "2026-12-02",
    schedule: { type: "custom", dates: ["2026-12-02", "2026-12-04"], days: [] },
    counts: {
      "2026-12-01": 999,
      "2026-12-02": 5,
      "2026-12-03": 20,
      "2026-12-10": 999,
      "2026-12-11": 999,
    },
  });
  const stats = activityStats(board, m, "2026-12-04");
  assert.equal(stats.targetCount, 20);
  assert.equal(stats.counted, 25);
  assert.equal(stats.percent, 25);
  assert.equal(stats.overdonePercent, 100);
  assert.equal(stats.totalPercent, 125);
  assert.equal(
    activityStats(board, { ...m, targetCount: 50 }, "2026-12-04").percent,
    5,
  );
  assert.equal(canEditProgress(board, m, "2026-12-03"), false);
});

test("one-time quantities sum daily entries, preserve history, and allow correcting past counts", () => {
  const m = member({
    mode: "once",
    counts: { "2026-12-01": 5, "2026-12-02": 5 },
  });
  assert.equal(progressAt(board, m, "2026-12-01")?.value, 0.5);
  assert.equal(progressAt(board, m, "2026-12-03")?.value, 1);
  assert.equal(isPlanned(board, m, "2026-12-02"), true);
  assert.equal(isPlanned(board, m, "2026-12-03"), false);
  assert.equal(canEditProgress(board, m, "2026-12-01"), true);
  assert.equal(progressOnDay(board, m, "2026-12-03"), 0);
  const stats = activityStats(board, m, "2026-12-03");
  assert.equal(stats.targetCount, 10);
  assert.equal(stats.percent, 100);
  assert.equal(stats.bestStreak, 0);
});
