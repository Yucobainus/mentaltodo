import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Timer, Play, Pause, Square, ChevronDown, Coffee } from "lucide-react";
import type { AppData } from "../shared/types";
import {
  beginTimer,
  pauseTimer,
  resumeTimer,
  stopTimer,
  parseTimer,
  timerDurations,
  timerSnapshot,
  type TimerMode,
  type TimerState,
} from "../shared/timer";
import { clockLabel, durationLabel, isTimed } from "../shared/time";
import { placements } from "../shared/tree";

export function useTimer(userId: string) {
  const key = `mental-timer-v1:${userId}`;
  const [state, setState] = useState<TimerState | null>(() => {
    try {
      return parseTimer(localStorage.getItem(key));
    } catch {
      return null;
    }
  });
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<TimerMode>(state?.mode ?? "stopwatch");
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    try {
      if (state) localStorage.setItem(key, JSON.stringify(state));
      else localStorage.removeItem(key);
    } catch {
      /* The timer still works when browser storage is unavailable. */
    }
  }, [key, state]);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === key) {
        setState(parseTimer(event.newValue));
        setNow(Date.now());
      }
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [key]);
  useEffect(() => {
    if (state?.status !== "running") return;
    const tick = () => setNow(Date.now());
    tick();
    const interval = window.setInterval(tick, 1000);
    return () => window.clearInterval(interval);
  }, [state?.status]);
  const snapshot = state ? timerSnapshot(state, now) : null;
  const durations = useMemo(
    () => (state?.status === "stopped" ? timerDurations(state, now) : []),
    [state, state?.status === "stopped" ? now : 0],
  );
  function start(targetMembershipId?: string) {
    setOpen(true);
    const at = Date.now();
    setNow(at);
    setState(
      (current) =>
        current ??
        beginTimer(mode, at, crypto.randomUUID(), targetMembershipId),
    );
  }
  function pause() {
    const at = Date.now();
    setNow(at);
    setState((current) => (current ? pauseTimer(current, at) : null));
  }
  function resume() {
    const at = Date.now();
    setNow(at);
    setState((current) => (current ? resumeTimer(current, at) : null));
  }
  function stop() {
    const at = Date.now();
    setNow(at);
    setOpen(true);
    setState((current) => (current ? stopTimer(current, at) : null));
  }
  function clear(id: string) {
    setState((current) => (current?.id === id ? null : current));
  }
  function detachTargets(ids: string[]) {
    setState((current) =>
      current?.targetMembershipId && ids.includes(current.targetMembershipId)
        ? { ...current, targetMembershipId: undefined }
        : current,
    );
  }
  return {
    state,
    snapshot,
    durations,
    open,
    setOpen,
    mode,
    setMode,
    start,
    pause,
    resume,
    stop,
    clear,
    detachTargets,
  };
}
export type TimerController = ReturnType<typeof useTimer>;

export function TimerWidget({
  timer,
  data,
  busy,
  error,
  submit,
}: {
  timer: TimerController;
  data: AppData;
  busy: boolean;
  error: string;
  submit: (path: string, method: string, body: unknown) => Promise<boolean>;
}) {
  const { state, snapshot } = timer;
  const [boardId, setBoardId] = useState("");
  const [membershipId, setMembershipId] = useState("");
  const [saveError, setSaveError] = useState("");
  const allPlacements = placements(data);
  useEffect(() => {
    if (state?.status !== "stopped") return;
    const target = allPlacements.find(
      (p) => p.membership.id === state.targetMembershipId,
    )?.membership;
    setBoardId(target?.boardId ?? "");
    setMembershipId(target?.id ?? "");
    setSaveError("");
  }, [state?.id, state?.status, state?.targetMembershipId]);
  const available = allPlacements
    .filter(({ membership: m, activity }) => {
      const board = data.boards.find((b) => b.id === m.boardId);
      return (
        isTimed(m) &&
        activity?.kind === "timed" &&
        board &&
        timer.durations.every(
          (entry) =>
            entry.date >= board.startDate &&
            entry.date <= board.endDate &&
            entry.date >= m.addedAt,
        )
      );
    })
    .map((p) => p.membership);
  const choices = available.filter((m) => m.boardId === boardId);
  const canSave =
    !!snapshot?.workMs && available.some((m) => m.id === membershipId);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!state || state.status !== "stopped" || !canSave) return;
    setSaveError("");
    if (
      await submit(`/memberships/${membershipId}/time-sessions`, "POST", {
        id: state.id,
        source: state.mode,
        durations: timer.durations,
      })
    ) {
      timer.clear(state.id);
      timer.setOpen(false);
    } else
      setSaveError("Сессия остаётся в виджете. Попробуйте зачесть её ещё раз.");
  }
  const currentMode = state?.mode ?? timer.mode;
  return (
    <aside className="timer-widget" aria-label="Виджет таймера">
      {timer.open && (
        <section className="timer-panel" aria-label="Таймер и Pomodoro">
          <header>
            <strong>
              <Timer size={18} />
              Ваше время
            </strong>
            <button
              className="icon-button"
              onClick={() => timer.setOpen(false)}
              aria-label="Свернуть таймер"
            >
              <ChevronDown size={20} />
            </button>
          </header>
          <div className="timer-modes" role="group" aria-label="Режим таймера">
            <button
              disabled={!!state}
              className={currentMode === "stopwatch" ? "active" : ""}
              onClick={() => timer.setMode("stopwatch")}
            >
              Секундомер
            </button>
            <button
              disabled={!!state}
              className={currentMode === "pomodoro" ? "active" : ""}
              onClick={() => timer.setMode("pomodoro")}
            >
              Pomodoro
            </button>
          </div>
          <p className="timer-phase" aria-live="polite">
            {state?.status === "stopped"
              ? "Сессия завершена"
              : state?.status === "paused"
                ? "Пауза"
                : currentMode === "pomodoro"
                  ? `${snapshot?.onBreak ? "Отдых" : "Фокус"} · круг ${snapshot?.cycle ?? 1}`
                  : "Каждый небольшой шаг считается"}
            {snapshot?.onBreak && state?.status !== "stopped" && (
              <Coffee size={16} />
            )}
          </p>
          <div
            className="timer-digits"
            role="timer"
            aria-label={
              currentMode === "pomodoro" && state?.status !== "stopped"
                ? "До конца интервала"
                : "Рабочее время"
            }
          >
            {clockLabel(
              currentMode === "pomodoro" && state?.status !== "stopped"
                ? Math.ceil((snapshot?.remainingMs ?? 25 * 60 * 1000) / 1000) *
                    1000
                : (snapshot?.workMs ?? 0),
            )}
          </div>
          <p className="timer-caption">
            {currentMode === "pomodoro"
              ? "25 минут фокуса · 5 минут отдыха. Отдых не засчитывается."
              : "Паузы не входят в рабочее время."}
          </p>
          {state?.status !== "stopped" ? (
            <>
              <div className="timer-controls">
                {!state ? (
                  <button
                    className="button primary"
                    onClick={() => timer.start()}
                  >
                    <Play size={16} />
                    Старт
                  </button>
                ) : (
                  <>
                    <button
                      className="button secondary"
                      onClick={
                        state.status === "running" ? timer.pause : timer.resume
                      }
                    >
                      {state.status === "running" ? (
                        <>
                          <Pause size={16} />
                          Пауза
                        </>
                      ) : (
                        <>
                          <Play size={16} />
                          Продолжить
                        </>
                      )}
                    </button>
                    <button className="button primary" onClick={timer.stop}>
                      <Square size={15} />
                      Стоп
                    </button>
                  </>
                )}
              </div>
              <p className="timer-caption">
                После остановки выберите доску и активность для зачёта времени.
              </p>
              {state && (
                <p className="timer-total">
                  Рабочее время: {durationLabel(snapshot?.workMs ?? 0)}
                </p>
              )}
            </>
          ) : (
            <form className="timer-save" onSubmit={save}>
              <p>
                В зачёт: <strong>{durationLabel(snapshot?.workMs ?? 0)}</strong>
              </p>
              {available.length ? (
                <>
                  <label>
                    Доска
                    <select
                      required
                      value={
                        available.some((m) => m.boardId === boardId)
                          ? boardId
                          : ""
                      }
                      onChange={(e) => {
                        setBoardId(e.target.value);
                        setMembershipId("");
                        setSaveError("");
                      }}
                    >
                      <option value="" disabled>
                        Выберите доску
                      </option>
                      {data.boards
                        .filter((board) =>
                          available.some((m) => m.boardId === board.id),
                        )
                        .map((board) => (
                          <option key={board.id} value={board.id}>
                            {board.title}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label>
                    Активность
                    <select
                      required
                      value={
                        choices.some((m) => m.id === membershipId)
                          ? membershipId
                          : ""
                      }
                      onChange={(e) => {
                        setMembershipId(e.target.value);
                        setSaveError("");
                      }}
                    >
                      <option value="" disabled>
                        Выберите активность
                      </option>
                      {choices.map((m) => (
                        <option key={m.id} value={m.id}>
                          {
                            allPlacements.find((p) => p.membership.id === m.id)
                              ?.path
                          }
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              ) : (
                <p className="timer-caption">
                  Нет подходящей активности с учётом времени. Создайте её и
                  добавьте на доску с периодом, охватывающим дни сессии. Время
                  останется здесь до зачёта.
                </p>
              )}
              {saveError && (
                <p role="alert" className="timer-error">
                  {error || saveError}
                </p>
              )}
              <button className="button primary" disabled={busy || !canSave}>
                {busy ? "Сохраняем…" : "Зачесть время"}
              </button>
              <div className="timer-save-actions">
                <button
                  type="button"
                  className="text-button"
                  onClick={() => timer.setOpen(false)}
                >
                  Оставить на потом
                </button>
                <button
                  type="button"
                  className="text-button"
                  disabled={busy}
                  onClick={() => {
                    timer.clear(state.id);
                    setSaveError("");
                  }}
                >
                  Не сохранять
                </button>
              </div>
            </form>
          )}
        </section>
      )}
      <button
        className={`timer-launcher ${state?.status === "running" ? "running" : ""}`}
        aria-label={timer.open ? "Свернуть таймер" : "Открыть таймер"}
        aria-expanded={timer.open}
        onClick={() => timer.setOpen(!timer.open)}
      >
        <Timer size={21} />
        <span>
          {state
            ? state.status === "stopped"
              ? "Зачесть время"
              : clockLabel(snapshot?.workMs ?? 0)
            : "Таймер"}
        </span>
      </button>
    </aside>
  );
}
