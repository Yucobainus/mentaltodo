import { useEffect, useRef } from "react";
import { Modal } from "./ui";
import type { AppData } from "../shared/types";

export type DeleteTarget = {
  kind: "board" | "activity" | "membership";
  id: string;
};

export function DeleteConfirmation({
  target,
  data,
  busy,
  timerAffected,
  close,
  confirm,
}: {
  target: DeleteTarget;
  data: AppData;
  busy: boolean;
  timerAffected: boolean;
  close: () => void;
  confirm: () => Promise<void>;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    cancel.current?.focus();
  }, []);
  const membership = data.memberships.find((m) => m.id === target.id);
  const board = data.boards.find(
    (b) => b.id === (target.kind === "board" ? target.id : membership?.boardId),
  );
  const activity = data.activities.find(
    (a) =>
      a.id ===
      (target.kind === "activity" ? target.id : membership?.activityId),
  );
  const title =
    target.kind === "board"
      ? "Удалить доску?"
      : target.kind === "activity"
        ? "Удалить активность?"
        : "Убрать активность с доски?";
  const affected = data.memberships.filter((m) =>
    target.kind === "board"
      ? m.boardId === target.id
      : target.kind === "activity"
        ? m.activityId === target.id
        : m.id === target.id,
  );
  const boards = data.boards.filter((b) =>
    affected.some((m) => m.boardId === b.id),
  );
  return (
    <Modal
      title={title}
      onClose={() => {
        if (!busy) close();
      }}
    >
      <div className="form-body delete-confirmation">
        <p className="delete-name">
          {target.kind === "board" ? board?.title : activity?.title}
        </p>
        {target.kind === "board" ? (
          <p>
            Доска и история всех её активностей будут удалены. Активности
            останутся в библиотеке, их размещения на других досках сохранятся.
          </p>
        ) : target.kind === "activity" ? (
          <p>
            Активность будет удалена из библиотеки и со всех досок вместе с
            заметками и всей историей выполнения.
          </p>
        ) : (
          <p>
            Активность будет убрана с доски «{board?.title}» вместе с её
            историей на этой доске. В библиотеке и на других досках она
            сохранится.
          </p>
        )}
        <p className="field-hint">
          Будут удалены размещения: {affected.length}. История включает отметки,
          чек-листы, количества, повторы и зачтённые сессии времени.
        </p>
        {target.kind === "activity" && boards.length > 0 && (
          <div>
            <p>Затронутые доски:</p>
            <ul className="delete-board-list">
              {boards.map((b) => (
                <li key={b.id}>{b.title}</li>
              ))}
            </ul>
          </div>
        )}
        {timerAffected && (
          <p className="delete-timer-note">
            Незачтённое время останется в виджете. При зачёте выберите другую
            активность; запущенный таймер продолжит отсчёт.
          </p>
        )}
        <p>Восстановить удалённые данные не получится.</p>
        <footer className="modal-footer">
          <button
            ref={cancel}
            className="button secondary"
            type="button"
            disabled={busy}
            onClick={close}
          >
            Отмена
          </button>
          <button
            className="button danger"
            type="button"
            disabled={busy}
            onClick={() => {
              void confirm();
            }}
          >
            {busy
              ? "Удаляем…"
              : target.kind === "membership"
                ? "Убрать с доски"
                : target.kind === "board"
                  ? "Удалить доску"
                  : "Удалить активность"}
          </button>
        </footer>
      </div>
    </Modal>
  );
}
