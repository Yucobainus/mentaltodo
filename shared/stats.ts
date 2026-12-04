import type {
  ActivityStats,
  Board,
  BoardActivity,
  DateKey,
  Schedule,
} from "./types.js";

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
  return dateRange(
    board.startDate > membership.addedAt ? board.startDate : membership.addedAt,
    board.endDate,
  ).filter((date) => matchesSchedule(date, membership.schedule));
}
export function isPlanned(
  board: Board,
  membership: BoardActivity,
  date: DateKey,
) {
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
