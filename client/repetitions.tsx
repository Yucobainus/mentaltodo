import { useEffect, useRef } from "react";
import { Repeat2, Undo2 } from "lucide-react";
import type { Board, BoardActivity } from "../shared/types";
import {
  inActivityPeriod,
  matchesSchedule,
  performanceAt,
  repetitionsOnDate,
} from "../shared/stats";

export function RepetitionControls({
  board,
  membership,
  date,
  today,
  busy,
  title,
  save,
}: {
  board: Board;
  membership: BoardActivity;
  date: string;
  today: string;
  busy: boolean;
  title: string;
  save: (path: string, method: string, body: unknown) => Promise<boolean>;
}) {
  const pending = useRef<string | null>(null);
  useEffect(() => {
    if (
      pending.current &&
      membership.repetitions?.some((entry) => entry.id === pending.current)
    )
      pending.current = null;
  }, [membership.repetitions]);
  const entries = repetitionsOnDate(membership, date);
  const latest = entries.at(-1);
  const allowed =
    date <= today &&
    inActivityPeriod(board, membership, date) &&
    (membership.mode === "once" || matchesSchedule(date, membership.schedule));
  const complete = performanceAt(board, membership, date).clean >= 1;
  async function repeat() {
    pending.current ??= crypto.randomUUID();
    if (
      await save(
        `/memberships/${membership.id}/repetitions/${pending.current}`,
        "PUT",
        { date, done: true },
      )
    )
      pending.current = null;
    else await save("/bootstrap", "GET", undefined);
  }
  return (
    <div className="repetition-controls">
      <button
        className="button secondary small"
        disabled={busy || !allowed || !complete}
        title={
          complete
            ? "Добавить одно дополнительное выполнение"
            : "Сначала завершите основное выполнение"
        }
        aria-label={`Сделал ещё раз: ${title}`}
        onClick={() => {
          void repeat();
        }}
      >
        <Repeat2 size={15} />
        Сделал ещё раз
      </button>
      {entries.length > 0 && (
        <>
          <span>Дополнительных выполнений: {entries.length}</span>
          <button
            className="text-button"
            disabled={busy}
            aria-label={`Отменить последнее повторение: ${title}`}
            onClick={() => {
              if (latest)
                void save(
                  `/memberships/${membership.id}/repetitions/${latest.id}`,
                  "PUT",
                  { date, done: false },
                );
            }}
          >
            <Undo2 size={15} />
            Отменить повтор
          </button>
        </>
      )}
    </div>
  );
}
