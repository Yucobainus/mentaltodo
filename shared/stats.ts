import type {
  ActivityStats,
  Board,
  BoardActivity,
  DateKey,
  ProgressEntry,
  Schedule,
} from "./types.js";
import {
  isTimed,
  targetMilliseconds,
  timeAt,
  timeOnDate,
  timeThrough,
} from "./time.js";
import {
  isQuantity,
  countAt,
  countOnDate,
  countTarget,
  countThrough,
} from "./quantity.js";
import { isGroup } from "./tree.js";

export const toDate = (key: DateKey) => new Date(`${key}T00:00:00.000Z`);
export const dateKey = (date: Date) => date.toISOString().slice(0, 10);
export const addDays = (key: DateKey, offset: number): DateKey => {
  const date = toDate(key);
  date.setUTCDate(date.getUTCDate() + offset);
  return dateKey(date);
};
export function todayKey() {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Moscow" }).format(
    new Date(),
  );
}
export function dateRange(start: DateKey, end: DateKey): DateKey[] {
  const dates: DateKey[] = [];
  for (let day = start; day <= end; day = addDays(day, 1)) dates.push(day);
  return dates;
}
export function matchesSchedule(date: DateKey, schedule: Schedule) {
  if (schedule.type === "daily") return true;
  if (schedule.type === "custom") return schedule.dates.includes(date);
  const value =
    schedule.type === "weekly"
      ? toDate(date).getUTCDay()
      : toDate(date).getUTCDate();
  return schedule.days.includes(value);
}
export function plannedDates(board: Board, membership: BoardActivity) {
  if (membership.mode === "once") {
    const start =
      board.startDate > membership.addedAt
        ? board.startDate
        : membership.addedAt;
    return start <= board.endDate ? [start] : [];
  }
  return dateRange(
    board.startDate > membership.addedAt ? board.startDate : membership.addedAt,
    board.endDate,
  ).filter((date) => matchesSchedule(date, membership.schedule));
}
export function inActivityPeriod(
  board: Board,
  membership: BoardActivity,
  date: DateKey,
) {
  return (
    date >= board.startDate &&
    date <= board.endDate &&
    date >= membership.addedAt
  );
}
export function onceProgressDates(board: Board, membership: BoardActivity) {
  return Object.keys(membership.onceProgress ?? {})
    .filter((date) => inActivityPeriod(board, membership, date))
    .sort();
}
export function progressAt(
  board: Board,
  membership: BoardActivity,
  date: DateKey,
): ProgressEntry | undefined {
  if (isGroup(membership)) {
    const children = membership.children ?? [];
    if (!children.length) return undefined;
    return {
      value:
        children.reduce(
          (sum, child) =>
            sum + Math.min(1, progressAt(board, child, date)?.value ?? 0),
          0,
        ) / children.length,
      completedSubtasks: [],
    };
  }
  if (isQuantity(membership)) {
    const count = countAt(board, membership, date);
    return count > 0
      ? { value: count / countTarget(membership), completedSubtasks: [] }
      : undefined;
  }
  if (isTimed(membership)) {
    const duration = timeAt(board, membership, date);
    return duration > 0
      ? {
          value: duration / targetMilliseconds(membership),
          completedSubtasks: [],
        }
      : undefined;
  }
  if (membership.mode !== "once") return membership.progress[date];
  const latest = onceProgressDates(board, membership)
    .filter((day) => day <= date)
    .at(-1);
  return latest ? membership.onceProgress![latest] : undefined;
}
export function canEditProgress(
  board: Board,
  membership: BoardActivity,
  date: DateKey,
) {
  if (isTimed(membership) || isGroup(membership)) return false;
  if (!inActivityPeriod(board, membership, date)) return false;
  if (membership.mode !== "once")
    return matchesSchedule(date, membership.schedule);
  if (isQuantity(membership)) return true;
  const latest = onceProgressDates(board, membership).at(-1);
  return !latest || date >= latest;
}
export function progressOnDay(
  board: Board,
  membership: BoardActivity,
  date: DateKey,
): number {
  if (!inActivityPeriod(board, membership, date)) return 0;
  if (isGroup(membership)) {
    const children = membership.children ?? [];
    return children.length
      ? children.reduce(
          (sum, child) => sum + Math.min(1, progressOnDay(board, child, date)),
          0,
        ) / children.length
      : 0;
  }
  if (isQuantity(membership))
    return countOnDate(membership, date) / countTarget(membership);
  if (isTimed(membership))
    return timeOnDate(membership, date) / targetMilliseconds(membership);
  if (membership.mode !== "once")
    return matchesSchedule(date, membership.schedule)
      ? (membership.progress[date]?.value ?? 0)
      : 0;
  const entry = membership.onceProgress?.[date];
  return entry
    ? Math.max(
        0,
        entry.value -
          (progressAt(board, membership, addDays(date, -1))?.value ?? 0),
      )
    : 0;
}
export function isPlanned(
  board: Board,
  membership: BoardActivity,
  date: DateKey,
) {
  if (membership.mode === "once") {
    return (
      inActivityPeriod(board, membership, date) &&
      ((progressAt(board, membership, date)?.value ?? 0) < 1 ||
        (isGroup(membership)
          ? progressOnDay(board, membership, date) > 0
          : isQuantity(membership)
            ? countOnDate(membership, date) > 0
            : isTimed(membership)
              ? timeOnDate(membership, date) > 0
              : (membership.onceProgress?.[date]?.value ?? 0) >= 1))
    );
  }
  return (
    date >= board.startDate &&
    date <= board.endDate &&
    date >= membership.addedAt &&
    matchesSchedule(date, membership.schedule)
  );
}
export function activityStats(
  board: Board,
  membership: BoardActivity,
  today: DateKey,
): ActivityStats {
  if (isGroup(membership)) {
    const dates = plannedDates(board, membership);
    const children = (membership.children ?? []).map((child) =>
      activityStats(board, child, today),
    );
    const percent = children.length
      ? children.reduce((sum, child) => sum + Math.min(100, child.percent), 0) /
        children.length
      : 0;
    let bestStreak = 0,
      currentStreak = 0;
    if (membership.mode !== "once")
      for (const date of dates.filter((day) => day <= today)) {
        if ((progressAt(board, membership, date)?.value ?? 0) >= 1)
          currentStreak++;
        else if (date !== today) currentStreak = 0;
        bestStreak = Math.max(bestStreak, currentStreak);
      }
    const start =
      board.startDate > membership.addedAt
        ? board.startDate
        : membership.addedAt;
    const period =
      membership.mode === "once" && dates.length
        ? dateRange(start, board.endDate)
        : dates;
    return {
      planned: dates.length,
      completed: (dates.length * percent) / 100,
      percent,
      expectedPercent: period.length
        ? (period.filter((day) => day <= today).length / period.length) * 100
        : 0,
      bestStreak,
      currentStreak,
      missed: children.length
        ? children.reduce((sum, child) => sum + child.missed, 0) /
          children.length
        : 0,
    };
  }
  if (isTimed(membership) || isQuantity(membership)) {
    const dates = plannedDates(board, membership);
    const elapsed = dates.filter((date) => date <= today);
    const quantity = isQuantity(membership);
    const goal = quantity
      ? countTarget(membership)
      : targetMilliseconds(membership);
    const tracked = quantity
      ? countThrough(board, membership, today)
      : timeThrough(board, membership, today);
    const onDate = (date: DateKey) =>
      quantity ? countOnDate(membership, date) : timeOnDate(membership, date);
    const target = dates.length * goal;
    let bestStreak = 0;
    let running = 0;
    if (membership.mode !== "once") {
      for (const date of elapsed) {
        if (onDate(date) >= goal) running++;
        else if (date !== today) running = 0;
        bestStreak = Math.max(bestStreak, running);
      }
    }
    const start =
      board.startDate > membership.addedAt
        ? board.startDate
        : membership.addedAt;
    const period =
      membership.mode === "once" && dates.length
        ? dateRange(start, board.endDate)
        : dates;
    return {
      planned: dates.length,
      completed: tracked / goal,
      percent: target ? Math.min(100, (tracked / target) * 100) : 0,
      expectedPercent: period.length
        ? (period.filter((date) => date <= today).length / period.length) * 100
        : 0,
      bestStreak,
      currentStreak: running,
      missed:
        membership.mode === "once"
          ? today > board.endDate && dates.length
            ? Math.max(0, 1 - tracked / goal)
            : 0
          : elapsed
              .filter((date) => date < today)
              .reduce(
                (sum, date) => sum + Math.max(0, 1 - onDate(date) / goal),
                0,
              ),
      ...(quantity
        ? { counted: tracked, targetCount: target }
        : { trackedMs: tracked, targetMs: target }),
    };
  }
  if (membership.mode === "once") {
    const start =
      board.startDate > membership.addedAt
        ? board.startDate
        : membership.addedAt;
    const planned = start <= board.endDate ? 1 : 0;
    const completed = planned
      ? (progressAt(board, membership, today)?.value ?? 0)
      : 0;
    const period = planned ? dateRange(start, board.endDate) : [];
    return {
      planned,
      completed,
      percent: completed * 100,
      expectedPercent: period.length
        ? (period.filter((date) => date <= today).length / period.length) * 100
        : 0,
      bestStreak: 0,
      currentStreak: 0,
      missed: planned && today > board.endDate ? 1 - completed : 0,
    };
  }
  const dates = plannedDates(board, membership);
  const elapsed = dates.filter((date) => date <= today);
  const completed = elapsed.reduce(
    (sum, date) => sum + (membership.progress[date]?.value ?? 0),
    0,
  );
  let bestStreak = 0;
  let running = 0;
  for (const date of elapsed) {
    if ((membership.progress[date]?.value ?? 0) >= 1) running++;
    else if (date !== today) running = 0;
    bestStreak = Math.max(bestStreak, running);
  }
  return {
    planned: dates.length,
    completed,
    percent: dates.length ? (completed / dates.length) * 100 : 0,
    expectedPercent: dates.length ? (elapsed.length / dates.length) * 100 : 0,
    bestStreak,
    currentStreak: running,
    missed: elapsed
      .filter((date) => date < today)
      .reduce(
        (sum, date) => sum + 1 - (membership.progress[date]?.value ?? 0),
        0,
      ),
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
  return {
    percent: relevant.length
      ? relevant.reduce((sum, s) => sum + s.percent, 0) / relevant.length
      : 0,
    expectedPercent: relevant.length
      ? relevant.reduce((sum, s) => sum + s.expectedPercent, 0) /
        relevant.length
      : 0,
    bestStreak: Math.max(0, ...stats.map((s) => s.bestStreak)),
    completed: stats.reduce((sum, s) => sum + s.completed, 0),
    planned: stats.reduce((sum, s) => sum + s.planned, 0),
  };
}
