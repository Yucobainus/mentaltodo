import type { Board, BoardActivity, DateKey, ProgressEntry } from "./types.js";
import {
  addDays,
  dateRange,
  inActivityPeriod,
  matchesSchedule,
  plannedDates,
} from "./calendar.js";
import { isGroup } from "./tree.js";
import { isTimed, targetMilliseconds, timeAt, timeOnDate } from "./time.js";
import { isQuantity, countAt, countOnDate, countTarget } from "./quantity.js";

export interface Performance {
  clean: number;
  overdone: number;
  total: number;
}
const performance = (clean: number, overdone: number): Performance => ({
  clean,
  overdone,
  total: clean + overdone,
});
const zero = () => performance(0, 0);
const modeOf = (membership: BoardActivity) => membership.mode ?? "repeating";
export function onceProgressDates(board: Board, membership: BoardActivity) {
  return Object.keys(membership.onceProgress ?? {})
    .filter((date) => inActivityPeriod(board, membership, date))
    .sort();
}
export function baseProgressAt(
  board: Board,
  membership: BoardActivity,
  date: DateKey,
): ProgressEntry | undefined {
  if (isTimed(membership)) {
    const value =
      timeAt(board, membership, date) / targetMilliseconds(membership);
    return value > 0 ? { value, completedSubtasks: [] } : undefined;
  }
  if (isQuantity(membership)) {
    const value = countAt(board, membership, date) / countTarget(membership);
    return value > 0 ? { value, completedSubtasks: [] } : undefined;
  }
  if (membership.mode !== "once") return membership.progress[date];
  const latest = onceProgressDates(board, membership)
    .filter((day) => day <= date)
    .at(-1);
  return latest ? membership.onceProgress![latest] : undefined;
}
export function repetitionsOnDate(membership: BoardActivity, date: DateKey) {
  return (membership.repetitions ?? []).filter(
    (entry) =>
      entry.active && entry.mode === modeOf(membership) && entry.date === date,
  );
}
function repetitionCountAt(
  board: Board,
  membership: BoardActivity,
  date: DateKey,
) {
  return (membership.repetitions ?? []).filter(
    (entry) =>
      entry.active &&
      entry.mode === modeOf(membership) &&
      inActivityPeriod(board, membership, entry.date) &&
      (membership.mode === "once" ? entry.date <= date : entry.date === date),
  ).length;
}
function mean(values: Performance[]): Performance {
  return values.length
    ? performance(
        values.reduce((sum, v) => sum + v.clean, 0) / values.length,
        values.reduce((sum, v) => sum + v.overdone, 0) / values.length,
      )
    : zero();
}
export function performanceAt(
  board: Board,
  membership: BoardActivity,
  date: DateKey,
): Performance {
  if (!inActivityPeriod(board, membership, date)) return zero();
  if (isGroup(membership))
    return mean(
      (membership.children ?? []).map((child) =>
        performanceAt(board, child, date),
      ),
    );
  const raw = baseProgressAt(board, membership, date)?.value ?? 0;
  const scheduled =
    membership.mode === "once" || matchesSchedule(date, membership.schedule);
  if (isTimed(membership) || isQuantity(membership))
    return performance(
      scheduled ? Math.min(1, raw) : 0,
      scheduled ? Math.max(0, raw - 1) : raw,
    );
  return performance(
    scheduled ? Math.min(1, raw) : 0,
    repetitionCountAt(board, membership, date) + (scheduled ? 0 : raw),
  );
}
export function progressAt(
  board: Board,
  membership: BoardActivity,
  date: DateKey,
): ProgressEntry | undefined {
  if (isGroup(membership))
    return membership.children?.length
      ? {
          value: performanceAt(board, membership, date).total,
          completedSubtasks: [],
        }
      : undefined;
  const base = baseProgressAt(board, membership, date);
  const total =
    (base?.value ?? 0) +
    (!(isTimed(membership) || isQuantity(membership))
      ? repetitionCountAt(board, membership, date)
      : 0);
  return base || total > 0
    ? { value: total, completedSubtasks: base?.completedSubtasks ?? [] }
    : undefined;
}
export function performanceOnDay(
  board: Board,
  membership: BoardActivity,
  date: DateKey,
): Performance {
  if (!inActivityPeriod(board, membership, date)) return zero();
  if (isGroup(membership))
    return mean(
      (membership.children ?? []).map((child) =>
        performanceOnDay(board, child, date),
      ),
    );
  if (membership.mode !== "once") return performanceAt(board, membership, date);
  if (isTimed(membership) || isQuantity(membership)) {
    const raw = isTimed(membership)
      ? timeOnDate(membership, date) / targetMilliseconds(membership)
      : countOnDate(membership, date) / countTarget(membership);
    const previous =
      baseProgressAt(board, membership, addDays(date, -1))?.value ?? 0;
    const clean = Math.max(
      0,
      Math.min(1, previous + raw) - Math.min(1, previous),
    );
    return performance(clean, Math.max(0, raw - clean));
  }
  const current = membership.onceProgress?.[date];
  const clean = current
    ? Math.max(
        0,
        current.value -
          (baseProgressAt(board, membership, addDays(date, -1))?.value ?? 0),
      )
    : 0;
  return performance(clean, repetitionsOnDate(membership, date).length);
}
export const progressOnDay = (
  board: Board,
  membership: BoardActivity,
  date: DateKey,
) => performanceOnDay(board, membership, date).total;

export interface PerformancePoint {
  date: DateKey;
  percent: number;
  overdonePercent: number;
  totalPercent: number;
}
export function activityTimeline(
  board: Board,
  membership: BoardActivity,
  asOf: DateKey,
  dates = dateRange(
    board.startDate,
    asOf < board.endDate ? asOf : board.endDate,
  ),
): PerformancePoint[] {
  const point = (
    date: DateKey,
    clean: number,
    extra: number,
  ): PerformancePoint => ({
    date,
    percent: clean,
    overdonePercent: extra,
    totalPercent: clean + extra,
  });
  if (isGroup(membership)) {
    const children = (membership.children ?? []).map((child) =>
      activityTimeline(board, child, asOf, dates),
    );
    return dates.map((date, index) =>
      point(
        date,
        children.length
          ? children.reduce((sum, series) => sum + series[index].percent, 0) /
              children.length
          : 0,
        children.length
          ? children.reduce(
              (sum, series) => sum + series[index].overdonePercent,
              0,
            ) / children.length
          : 0,
      ),
    );
  }
  const planned = plannedDates(board, membership).length;
  const daily: Record<DateKey, number> = {};
  if (isTimed(membership))
    for (const session of membership.timeSessions ?? [])
      for (const entry of session.durations)
        daily[entry.date] = (daily[entry.date] ?? 0) + entry.durationMs;
  if (isQuantity(membership))
    for (const [date, count] of Object.entries(membership.counts ?? {}))
      daily[date] = count;
  const repeats: Record<DateKey, number> = {};
  for (const entry of membership.repetitions ?? [])
    if (entry.active && entry.mode === modeOf(membership))
      repeats[entry.date] = (repeats[entry.date] ?? 0) + 1;
  let clean = 0,
    extra = 0,
    raw = 0,
    carried = 0;
  return dates.map((date) => {
    if (inActivityPeriod(board, membership, date)) {
      if (isTimed(membership) || isQuantity(membership)) {
        const units = daily[date] ?? 0;
        const goal = isTimed(membership)
          ? targetMilliseconds(membership)
          : countTarget(membership);
        const amount = units / goal;
        if (membership.mode === "once") {
          raw += units;
          clean = Math.min(1, raw / goal);
          extra = Math.max(0, raw / goal - 1);
        } else if (matchesSchedule(date, membership.schedule)) {
          clean += Math.min(1, amount);
          extra += Math.max(0, amount - 1);
        } else extra += amount;
      } else if (membership.mode === "once") {
        if (membership.onceProgress?.[date])
          carried = membership.onceProgress[date].value;
        clean = Math.min(1, carried);
        extra += repeats[date] ?? 0;
      } else {
        const amount = membership.progress[date]?.value ?? 0;
        if (matchesSchedule(date, membership.schedule))
          clean += Math.min(1, amount);
        else extra += amount;
        extra += repeats[date] ?? 0;
      }
    }
    return point(
      date,
      planned ? (clean * 100) / planned : 0,
      planned ? (extra * 100) / planned : 0,
    );
  });
}
export function boardTimeline(
  board: Board,
  memberships: BoardActivity[],
  asOf: DateKey,
): PerformancePoint[] {
  const dates = dateRange(
    board.startDate,
    asOf < board.endDate ? asOf : board.endDate,
  );
  const series = memberships
    .filter((m) => m.boardId === board.id && plannedDates(board, m).length > 0)
    .map((m) => activityTimeline(board, m, asOf, dates));
  return dates.map((date, index) => {
    const percent = series.length
      ? series.reduce((sum, values) => sum + values[index].percent, 0) /
        series.length
      : 0;
    const overdonePercent = series.length
      ? series.reduce((sum, values) => sum + values[index].overdonePercent, 0) /
        series.length
      : 0;
    return {
      date,
      percent,
      overdonePercent,
      totalPercent: percent + overdonePercent,
    };
  });
}
