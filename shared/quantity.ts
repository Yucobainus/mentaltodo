import type { Board, BoardActivity, DateKey } from "./types.js";

export const MAX_COUNT = 1_000_000;
export const isQuantity = (membership: BoardActivity) =>
  membership.tracking === "quantity";
export const countOnDate = (membership: BoardActivity, date: DateKey) =>
  membership.counts?.[date] ?? 0;
export const countTarget = (membership: BoardActivity) =>
  membership.targetCount ?? 10;
export function countThrough(
  board: Board,
  membership: BoardActivity,
  date: DateKey,
) {
  return Object.entries(membership.counts ?? {}).reduce(
    (sum, [day, count]) =>
      day >= board.startDate &&
      day >= membership.addedAt &&
      day <= board.endDate &&
      day <= date
        ? sum + count
        : sum,
    0,
  );
}
export const countAt = (
  board: Board,
  membership: BoardActivity,
  date: DateKey,
) =>
  membership.mode === "once"
    ? countThrough(board, membership, date)
    : countOnDate(membership, date);
