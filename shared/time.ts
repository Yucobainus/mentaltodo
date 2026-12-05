import type { Board, BoardActivity, TimeDuration } from "./types.js";

export function isTimed(membership: BoardActivity) {
  return membership.tracking === "time";
}
export function timeOnDate(membership: BoardActivity, date: string) {
  return (membership.timeSessions ?? []).reduce(
    (total, session) =>
      total +
      session.durations.reduce(
        (sum, entry) => sum + (entry.date === date ? entry.durationMs : 0),
        0,
      ),
    0,
  );
}
export function timeThrough(
  board: Board,
  membership: BoardActivity,
  date: string,
) {
  const start =
    board.startDate > membership.addedAt ? board.startDate : membership.addedAt;
  return (membership.timeSessions ?? []).reduce(
    (total, session) =>
      total +
      session.durations.reduce(
        (sum, entry) =>
          sum +
          (entry.date >= start &&
          entry.date <= board.endDate &&
          entry.date <= date
            ? entry.durationMs
            : 0),
        0,
      ),
    0,
  );
}
export function targetMilliseconds(membership: BoardActivity) {
  return (membership.targetSeconds ?? 3600) * 1000;
}
export function timeAt(board: Board, membership: BoardActivity, date: string) {
  return membership.mode === "once"
    ? timeThrough(board, membership, date)
    : timeOnDate(membership, date);
}
export function durationLabel(ms: number) {
  if (ms > 0 && ms < 1000) return "меньше 1 с";
  const seconds = Math.floor(Math.max(0, ms) / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const rest = seconds % 60;
  return [
    hours ? `${hours} ч` : "",
    minutes ? `${minutes} мин` : "",
    rest || (!hours && !minutes) ? `${rest} с` : "",
  ]
    .filter(Boolean)
    .join(" ");
}
export function clockLabel(ms: number) {
  const seconds = Math.floor(Math.max(0, ms) / 1000);
  const hours = Math.floor(seconds / 3600);
  return [
    hours ? String(hours).padStart(2, "0") : "",
    String(Math.floor(seconds / 60) % 60).padStart(2, "0"),
    String(seconds % 60).padStart(2, "0"),
  ]
    .filter(Boolean)
    .join(":");
}
const moscowDate = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Moscow",
});
export function splitWorkByDate(
  segments: { start: number; end: number }[],
): TimeDuration[] {
  const totals = new Map<string, number>();
  for (const segment of segments) {
    let cursor = segment.start;
    while (cursor < segment.end) {
      const date = moscowDate.format(new Date(cursor));
      const midnight = Date.parse(`${date}T00:00:00+03:00`) + 86_400_000;
      const end = Math.min(segment.end, midnight);
      totals.set(date, (totals.get(date) ?? 0) + end - cursor);
      cursor = end;
    }
  }
  return [...totals]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, durationMs]) => ({ date, durationMs: Math.round(durationMs) }))
    .filter((entry) => entry.durationMs > 0);
}
