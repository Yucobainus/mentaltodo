import type { ActivityStats, Board, BoardActivity, DateKey } from "./types.js";
import {
  dateRange,
  inActivityPeriod,
  matchesSchedule,
  plannedDates,
} from "./calendar.js";
import {
  activityTimeline,
  onceProgressDates,
  performanceAt,
  performanceOnDay,
} from "./performance.js";
import { isTimed, targetMilliseconds, timeThrough } from "./time.js";
import { isQuantity, countTarget, countThrough } from "./quantity.js";
import { isGroup } from "./tree.js";

export {
  toDate,
  dateKey,
  addDays,
  todayKey,
  dateRange,
  matchesSchedule,
  plannedDates,
  inActivityPeriod,
} from "./calendar.js";
export {
  baseProgressAt,
  progressAt,
  progressOnDay,
  onceProgressDates,
  performanceAt,
  performanceOnDay,
  repetitionsOnDate,
  boardTimeline,
} from "./performance.js";

export function canEditProgress(
  board: Board,
  membership: BoardActivity,
  date: DateKey,
) {
  if (
    isTimed(membership) ||
    isGroup(membership) ||
    !inActivityPeriod(board, membership, date)
  )
    return false;
  if (membership.mode !== "once")
    return matchesSchedule(date, membership.schedule);
  if (isQuantity(membership)) return true;
  const latest = onceProgressDates(board, membership).at(-1);
  return !latest || date >= latest;
}
export function isPlanned(
  board: Board,
  membership: BoardActivity,
  date: DateKey,
) {
  if (!inActivityPeriod(board, membership, date)) return false;
  if (membership.mode === "once")
    return (
      performanceAt(board, membership, date).clean < 1 ||
      performanceOnDay(board, membership, date).total > 0
    );
  return matchesSchedule(date, membership.schedule);
}
export function activityStats(
  board: Board,
  membership: BoardActivity,
  today: DateKey,
): ActivityStats {
  const dates = plannedDates(board, membership);
  const elapsed = dates.filter((date) => date <= today);
  const timeline = activityTimeline(board, membership, today);
  const final = timeline.at(-1);
  const percent = final?.percent ?? 0,
    overdonePercent = final?.overdonePercent ?? 0;
  const completed = (percent / 100) * dates.length,
    overdoneCompleted = (overdonePercent / 100) * dates.length;
  let bestStreak = 0,
    currentStreak = 0;
  if (membership.mode !== "once")
    for (const date of elapsed) {
      if (performanceAt(board, membership, date).clean >= 1) currentStreak++;
      else if (date !== today) currentStreak = 0;
      bestStreak = Math.max(bestStreak, currentStreak);
    }
  const start =
    board.startDate > membership.addedAt ? board.startDate : membership.addedAt;
  const period =
    membership.mode === "once" && dates.length
      ? dateRange(start, board.endDate)
      : dates;
  return {
    planned: dates.length,
    completed,
    overdoneCompleted,
    totalCompleted: completed + overdoneCompleted,
    percent,
    overdonePercent,
    totalPercent: percent + overdonePercent,
    expectedPercent: period.length
      ? (period.filter((date) => date <= today).length / period.length) * 100
      : 0,
    bestStreak,
    currentStreak,
    missed:
      membership.mode === "once"
        ? today > board.endDate && dates.length
          ? Math.max(0, 1 - percent / 100)
          : 0
        : elapsed
            .filter((date) => date < today)
            .reduce(
              (sum, date) =>
                sum + 1 - performanceAt(board, membership, date).clean,
              0,
            ),
    ...(isTimed(membership)
      ? {
          trackedMs: timeThrough(board, membership, today),
          targetMs: targetMilliseconds(membership) * dates.length,
        }
      : {}),
    ...(isQuantity(membership)
      ? {
          counted: countThrough(board, membership, today),
          targetCount: countTarget(membership) * dates.length,
        }
      : {}),
  };
}
export function boardStats(
  board: Board,
  memberships: BoardActivity[],
  today: DateKey,
) {
  const stats = memberships
    .filter((m) => m.boardId === board.id)
    .map((m) => activityStats(board, m, today));
  const relevant = stats.filter((s) => s.planned > 0);
  const average = (field: "percent" | "overdonePercent" | "expectedPercent") =>
    relevant.length
      ? relevant.reduce((sum, s) => sum + s[field], 0) / relevant.length
      : 0;
  const percent = average("percent"),
    overdonePercent = average("overdonePercent");
  return {
    percent,
    overdonePercent,
    totalPercent: percent + overdonePercent,
    expectedPercent: average("expectedPercent"),
    bestStreak: Math.max(0, ...stats.map((s) => s.bestStreak)),
    completed: stats.reduce((sum, s) => sum + s.completed, 0),
    overdoneCompleted: stats.reduce((sum, s) => sum + s.overdoneCompleted, 0),
    totalCompleted: stats.reduce((sum, s) => sum + s.totalCompleted, 0),
    planned: stats.reduce((sum, s) => sum + s.planned, 0),
  };
}
