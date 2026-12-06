import type { Board, BoardActivity, DateKey, Schedule } from "./types.js";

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
  const start =
    board.startDate > membership.addedAt ? board.startDate : membership.addedAt;
  if (membership.mode === "once") return start <= board.endDate ? [start] : [];
  return dateRange(start, board.endDate).filter((date) =>
    matchesSchedule(date, membership.schedule),
  );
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
