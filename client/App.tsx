import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowDownWideNarrow,
  BarChart3,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Flame,
  Layers,
  LayoutGrid,
  Leaf,
  LogOut,
  Menu,
  Plus,
  Pencil,
  Search,
  Settings2,
  Sparkles,
  Target,
  X,
  Clock3,
  Play,
  Pause,
  Square,
  Hash,
  Trash2,
} from "lucide-react";
import type {
  Activity,
  AppData,
  Board,
  BoardActivity,
  Bootstrap,
} from "../shared/types";
import {
  activityStats,
  addDays,
  boardStats,
  canEditProgress,
  dateRange,
  inActivityPeriod,
  isPlanned,
  progressAt,
  progressOnDay,
  performanceAt,
  performanceOnDay,
  toDate,
} from "../shared/stats";
import { request } from "./api";
import { useAuth } from "./auth";
import {
  ActivityGlyph,
  FormErrorContext,
  Modal,
  ProgressBar,
  formatDate,
  number,
  percent,
  scheduleLabel,
} from "./ui";
import { ActivityForm, AddActivityForm, BoardForm } from "./forms";
import { TimerWidget, useTimer, type TimerController } from "./timer";
import { timerDurations } from "../shared/timer";
import {
  countAt,
  countOnDate,
  countTarget,
  isQuantity,
} from "../shared/quantity";
import { QuantityInput } from "./quantity";
import { DeleteConfirmation, type DeleteTarget } from "./delete";
import { RepetitionControls } from "./repetitions";
import { ResultCharts } from "./results";
import {
  activityNodes,
  hasProgress as hasMembershipProgress,
  isGroup,
  membershipNodes,
  placements,
} from "../shared/tree";
import {
  durationLabel,
  isTimed,
  targetMilliseconds,
  timeAt,
} from "../shared/time";

type View = "board" | "activities" | "stats" | "activity";
type Dialog =
  | "new-board"
  | "edit-board"
  | "new-activity"
  | "add-activity"
  | "edit-membership"
  | "about"
  | null;
const getView = (): View =>
  location.hash.startsWith("#activity/")
    ? "activity"
    : ["activities", "stats"].includes(location.hash.slice(1))
      ? (location.hash.slice(1) as View)
      : "board";
const clampDate = (date: string, board: Board) =>
  date < board.startDate
    ? board.startDate
    : date > board.endDate
      ? board.endDate
      : date;

function DayCheck({
  value,
  label,
  disabled,
  disabledReason,
  onChange,
}: {
  value: number;
  label: string;
  disabled?: boolean;
  disabledReason?: string;
  onChange: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = value > 0 && value < 1;
  }, [value]);
  return (
    <label
      className={`day-check ${disabled ? "disabled" : ""}`}
      title={
        disabled
          ? (disabledReason ??
            "Отметка доступна в запланированные дни до сегодняшнего включительно")
          : label
      }
    >
      <input
        ref={ref}
        type="checkbox"
        aria-label={label}
        checked={value >= 1}
        disabled={disabled}
        onChange={onChange}
      />
      <span>
        {value >= 1 ? (
          <Check size={15} strokeWidth={2.5} />
        ) : value > 0 ? (
          <span className="partial-mark" />
        ) : null}
      </span>
    </label>
  );
}
function Notes({
  activity,
  save,
  busy,
}: {
  activity: Activity;
  save: (content: string) => Promise<boolean>;
  busy: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [content, setContent] = useState(activity.content);
  useEffect(() => {
    setContent(activity.content);
  }, [activity.content]);
  return (
    <div className="notes-block">
      <div className="notes-heading">
        <span>ЗАМЕТКИ И МАТЕРИАЛЫ</span>
        {!editing && (
          <button className="text-button" onClick={() => setEditing(true)}>
            {activity.content ? "Изменить" : "Добавить заметку"}
          </button>
        )}
      </div>
      {editing ? (
        <>
          <textarea
            autoFocus
            aria-label="Заметки к активности"
            maxLength={5000}
            rows={4}
            value={content}
            onChange={(e) => setContent(e.target.value)}
          />
          <div className="notes-actions">
            <button
              className="button secondary small"
              onClick={() => {
                setContent(activity.content);
                setEditing(false);
              }}
            >
              Отмена
            </button>
            <button
              className="button primary small"
              disabled={busy}
              onClick={async () => {
                if (await save(content)) setEditing(false);
              }}
            >
              Сохранить
            </button>
          </div>
        </>
      ) : activity.content ? (
        <p className="note-text">
          {activity.content.split(/(https?:\/\/[^\s]+)/g).map((part, i) =>
            /^https?:\/\//.test(part) ? (
              <a key={i} href={part} target="_blank" rel="noreferrer">
                {part}
              </a>
            ) : (
              part
            ),
          )}
        </p>
      ) : (
        <p className="empty-note">
          Здесь можно сохранить мысль, ссылку или напоминание.
        </p>
      )}
    </div>
  );
}
function ActivityRow({
  activity,
  membership,
  board,
  date,
  today,
  busy,
  mutate,
  expandedIds,
  toggle,
  editPlacement,
  editActivity,
  timer,
  nested = false,
}: {
  activity: Activity;
  membership: BoardActivity;
  board: Board;
  date: string;
  today: string;
  busy: boolean;
  mutate: (path: string, method: string, body: unknown) => Promise<boolean>;
  expandedIds: string[];
  toggle: (id: string) => void;
  editPlacement: () => void;
  editActivity: () => void;
  timer: TimerController;
  nested?: boolean;
}) {
  const expanded = expandedIds.includes(membership.id);
  const toggleExpanded = () => toggle(membership.id);
  const stats = activityStats(board, membership, today);
  const oneTime = membership.mode === "once";
  const timed = isTimed(membership);
  const quantity = isQuantity(membership);
  const group = isGroup(membership);
  const runningHere =
    timer.state?.targetMembershipId === membership.id &&
    timer.state.status !== "stopped";
  const liveWork =
    runningHere && timer.state
      ? timerDurations(timer.state, Date.now()).reduce(
          (sum, entry) =>
            sum +
            (oneTime
              ? entry.date <= date &&
                inActivityPeriod(board, membership, entry.date)
                ? entry.durationMs
                : 0
              : entry.date === date
                ? entry.durationMs
                : 0),
          0,
        )
      : 0;
  const entry = progressAt(board, membership, date);
  const performance = performanceAt(board, membership, date);
  const value = performance.clean;
  const trackingLabel = group
    ? "Группа подактивностей"
    : quantity
      ? "Активность по количеству"
      : "Активность с учётом времени";
  const completionLabel = value >= 1 ? "Выполнено" : "Ещё не выполнено";
  const scheduled = isPlanned(board, membership, date);
  const historical =
    !timed &&
    !group &&
    oneTime &&
    inActivityPeriod(board, membership, date) &&
    !canEditProgress(board, membership, date);
  const disabled =
    busy || !canEditProgress(board, membership, date) || date > today;
  const update = (body: object) =>
    mutate(`/memberships/${membership.id}/progress`, "PUT", { date, ...body });
  return (
    <article
      className={`activity-row ${expanded ? "expanded" : ""} ${value >= 1 ? "completed-row" : ""}`}
    >
      <div className="activity-main">
        {timed || quantity || group ? (
          <span
            className="time-activity-status"
            role="img"
            aria-label={`${activity.title}: ${completionLabel.toLowerCase()}${oneTime ? "" : " за выбранный день"}`}
            title={`${trackingLabel} · ${completionLabel}`}
          >
            {group ? (
              <Layers size={20} />
            ) : quantity ? (
              <Hash size={20} />
            ) : (
              <Clock3 size={20} />
            )}
            {value >= 1 && (
              <span className="activity-completion-check" aria-hidden="true">
                <Check size={10} strokeWidth={3} />
              </span>
            )}
          </span>
        ) : (
          <DayCheck
            value={value}
            label={`${value >= 1 ? "Отменить выполнение" : "Выполнить"}: ${activity.title}`}
            disabled={disabled}
            disabledReason={
              historical
                ? "Это история чек-листа. Измените его в последнюю дату отметки или позже."
                : undefined
            }
            onChange={() => {
              void update({ done: value < 1 });
            }}
          />
        )}
        <ActivityGlyph icon={activity.icon} />
        <button
          className="activity-name"
          onClick={toggleExpanded}
          aria-expanded={expanded}
          aria-controls={`details-${membership.id}`}
        >
          <strong>{activity.title}</strong>
          <span>
            {group && (
              <>
                {activity.children?.length ?? 0} подактивности
                <span className="meta-divider">·</span>
              </>
            )}
            {quantity && (
              <>
                {number(countAt(board, membership, date))} /{" "}
                {number(countTarget(membership))}
                <span className="meta-divider">·</span>
              </>
            )}
            {timed && (
              <>
                {durationLabel(timeAt(board, membership, date))} /{" "}
                {durationLabel(targetMilliseconds(membership))}
                <span className="meta-divider">·</span>
              </>
            )}
            {oneTime
              ? `Однократная${value >= 1 ? " · завершена" : ""}`
              : scheduled
                ? scheduleLabel(membership.schedule)
                : "Не запланировано на этот день"}
            {activity.kind === "composite" && (
              <>
                <span className="meta-divider">·</span>
                {entry?.completedSubtasks.length ?? 0}/
                {activity.subtasks.length} шага
              </>
            )}
          </span>
        </button>
        <div className="row-progress">
          <div>
            <span>За период</span>
            <strong>{percent(stats.percent)}</strong>
          </div>
          <ProgressBar
            value={stats.percent}
            expected={stats.expectedPercent}
            label={`Прогресс ${activity.title}`}
          />
          {stats.overdonePercent > 0 && (
            <small
              className="overdone-badge"
              aria-label={`Перевыполнено за период: ${activity.title}`}
            >
              +{percent(stats.overdonePercent)}
            </small>
          )}
        </div>
        {!oneTime ? (
          <span
            className={`streak ${stats.currentStreak >= 3 ? "warm" : ""}`}
            title={`Текущая серия: ${stats.currentStreak}. Лучшая: ${stats.bestStreak}`}
          >
            <Flame size={16} />
            <span>{stats.currentStreak}</span>
          </span>
        ) : (
          <span className="streak" aria-hidden="true" />
        )}
        <button
          className="icon-button activity-settings"
          onClick={editPlacement}
          disabled={busy}
          aria-label={`Настройки на этой доске: ${activity.title}`}
          title="Настройки на этой доске"
        >
          <Settings2 size={17} />
        </button>
        <button
          className="icon-button expand-button"
          onClick={toggleExpanded}
          aria-label={`${expanded ? "Свернуть" : "Подробнее"}: ${activity.title}`}
          aria-expanded={expanded}
          aria-controls={`details-${membership.id}`}
        >
          <ChevronDown size={18} />
        </button>
      </div>
      {performance.overdone > 0 && (
        <p className="activity-overdone">
          {oneTime ? "К выбранной дате" : "За выбранный день"}:{" "}
          <strong>{percent(performance.total * 100)}</strong> · перевыполнено +
          {percent(performance.overdone * 100)}
        </p>
      )}
      {!timed && !quantity && !group && (
        <RepetitionControls
          key={`${membership.id}:${date}`}
          board={board}
          membership={membership}
          date={date}
          today={today}
          busy={busy}
          title={activity.title}
          save={mutate}
        />
      )}
      {quantity && (
        <QuantityInput
          key={`${membership.id}:${date}:${countOnDate(membership, date)}`}
          title={activity.title}
          initial={countOnDate(membership, date)}
          target={countTarget(membership)}
          disabled={disabled}
          save={(quantity) => update({ quantity })}
        />
      )}
      {expanded && (
        <div
          className={`activity-details ${group ? "group-details" : ""}`}
          id={`details-${membership.id}`}
        >
          <div className="activity-edit-actions">
            <button
              className="text-button"
              onClick={editPlacement}
              disabled={busy}
            >
              <Settings2 size={16} />
              Настройки на этой доске
            </button>
            <button
              className="text-button"
              onClick={editActivity}
              disabled={busy}
            >
              <Pencil size={16} />
              {nested ? "Редактировать всю группу" : "Редактировать активность"}
            </button>
          </div>
          {(!nested || activity.description) && (
            <p className="activity-description">
              {activity.description || "У этой активности пока нет описания."}
            </p>
          )}
          {group && (
            <div
              className="activity-children"
              aria-label={`Подактивности: ${activity.title}`}
            >
              {(activity.children ?? []).map((child) => {
                const childMembership = membership.children?.find(
                  (m) => m.activityId === child.id,
                );
                return childMembership ? (
                  <ActivityRow
                    key={childMembership.id}
                    activity={child}
                    membership={childMembership}
                    board={board}
                    date={date}
                    today={today}
                    busy={busy}
                    mutate={mutate}
                    timer={timer}
                    editPlacement={editPlacement}
                    editActivity={editActivity}
                    expandedIds={expandedIds}
                    toggle={toggle}
                    nested
                  />
                ) : null;
              })}
            </div>
          )}
          {oneTime && !timed && !quantity && !group && (
            <p className="field-hint">
              Общий чек-лист этой доски. Выполненные шаги сохраняются между
              днями.
            </p>
          )}
          {historical && (
            <p className="field-hint">
              Вы просматриваете историю. Более поздние отметки уже сохранены;
              изменяйте чек-лист в последнюю дату отметки или позже.
            </p>
          )}
          {timed && (
            <div className="activity-time-controls">
              <p>
                До цели:{" "}
                <strong>
                  {durationLabel(
                    Math.max(
                      0,
                      targetMilliseconds(membership) -
                        timeAt(board, membership, date) -
                        liveWork,
                    ),
                  )}
                </strong>
              </p>
              <p className="activity-time-tracked">
                <Clock3 size={17} />
                <span>
                  {oneTime ? "Всего на доске" : "За выбранный день"}:{" "}
                  <strong>
                    {durationLabel(timeAt(board, membership, date))}
                  </strong>
                </span>
              </p>
              {timeAt(board, membership, date) + liveWork >
                targetMilliseconds(membership) && (
                <p className="overdone-text">
                  Сверх цели:{" "}
                  {durationLabel(
                    timeAt(board, membership, date) +
                      liveWork -
                      targetMilliseconds(membership),
                  )}{" "}
                  — в перевыполнение
                </p>
              )}
              <div className="activity-time-buttons">
                {runningHere ? (
                  <>
                    <button
                      className="button secondary small"
                      onClick={
                        timer.state?.status === "running"
                          ? timer.pause
                          : timer.resume
                      }
                    >
                      {timer.state?.status === "running" ? (
                        <>
                          <Pause size={15} />
                          Пауза
                        </>
                      ) : (
                        <>
                          <Play size={15} />
                          Продолжить
                        </>
                      )}
                    </button>
                    <button
                      className="button primary small"
                      onClick={timer.stop}
                    >
                      <Square size={14} />
                      Стоп
                    </button>
                    <span>
                      В сессии: {durationLabel(timer.snapshot?.workMs ?? 0)}
                    </span>
                  </>
                ) : (
                  <button
                    className="button primary small"
                    disabled={!inActivityPeriod(board, membership, today)}
                    onClick={() => timer.start(membership.id)}
                  >
                    <Play size={15} />
                    {timer.state ? "Открыть таймер" : "Запустить таймер"}
                  </button>
                )}
              </div>
              <p className="field-hint">
                После остановки проверьте, на какую доску зачесть время.
                Короткие сессии учитываются частично, время сверх цели —
                отдельно как перевыполнение.
              </p>
            </div>
          )}
          {activity.kind === "composite" && (
            <div className="subtasks">
              {activity.subtasks.map((subtask) => (
                <label
                  className={`subtask ${entry?.completedSubtasks.includes(subtask.id) ? "done" : ""}`}
                  key={subtask.id}
                >
                  <input
                    type="checkbox"
                    disabled={disabled}
                    checked={
                      entry?.completedSubtasks.includes(subtask.id) ?? false
                    }
                    onChange={() => {
                      const current = entry?.completedSubtasks ?? [];
                      void update({
                        completedSubtasks: current.includes(subtask.id)
                          ? current.filter((id) => id !== subtask.id)
                          : [...current, subtask.id],
                      });
                    }}
                  />
                  <span>{subtask.title}</span>
                </label>
              ))}
            </div>
          )}
          {!nested && (
            <Notes
              activity={activity}
              busy={busy}
              save={(content) =>
                mutate(`/activities/${activity.id}/notes`, "PATCH", { content })
              }
            />
          )}
          <div className="detail-summary">
            {!oneTime && (
              <span>
                <Flame size={14} />
                Лучшая серия: {stats.bestStreak}
              </span>
            )}
            <span>
              {quantity ? (
                `${number(stats.counted ?? 0)} / ${number(stats.targetCount ?? 0)} за период`
              ) : timed ? (
                `${durationLabel(stats.trackedMs ?? 0)} / ${durationLabel(stats.targetMs ?? 0)} за период`
              ) : (
                <>
                  {number(stats.completed)} из {stats.planned} выполнений ·
                  дополнительно {number(stats.overdoneCompleted)}
                </>
              )}
            </span>
            <span>Категория: {activity.category}</span>
          </div>
        </div>
      )}
    </article>
  );
}

export default function App() {
  const { user, signOut } = useAuth();
  const timer = useTimer(user.id);
  const [snapshot, setSnapshot] = useState<Bootstrap | null>(null);
  const [view, setView] = useState<View>(getView);
  const [boardId, setBoardId] = useState("");
  const [date, setDate] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [saved, setSaved] = useState(false);
  const [savedMessage, setSavedMessage] = useState("Сохранено");
  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [deleting, setDeleting] = useState<DeleteTarget | null>(null);
  const [mobileNav, setMobileNav] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "day">("all");
  const [sort, setSort] = useState("order");
  const [expanded, setExpanded] = useState<string[]>(["december-morning"]);
  const [initialActivityId, setInitialActivityId] = useState<string>();
  const [editingActivityId, setEditingActivityId] = useState(() =>
    location.hash.startsWith("#activity/") ? location.hash.slice(10) : "",
  );
  const [editingMembershipId, setEditingMembershipId] = useState("");
  const editorReturnView = useRef<"board" | "activities">("activities");

  const load = useCallback(async () => {
    setError("");
    try {
      const response = await request("/bootstrap");
      setSnapshot(response);
      const initialBoard = response.data.boards[0];
      if (initialBoard) {
        setBoardId(initialBoard.id);
        setDate(clampDate(response.today, initialBoard));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось загрузить данные");
    }
  }, []);
  useEffect(() => {
    void load();
    return () => {
      if (savedTimer.current) clearTimeout(savedTimer.current);
    };
  }, [load]);
  useEffect(() => {
    const handler = () => {
      setView(getView());
      setEditingActivityId(
        location.hash.startsWith("#activity/") ? location.hash.slice(10) : "",
      );
      setError("");
      setSearch("");
    };
    window.addEventListener("hashchange", handler);
    return () => window.removeEventListener("hashchange", handler);
  }, []);
  useEffect(() => {
    if (!mobileNav) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileNav(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileNav]);
  const navigate = (next: Exclude<View, "activity">) => {
    setError("");
    setView(next);
    location.hash = next;
    setSearch("");
    setMobileNav(false);
  };
  const openDialog = (next: Dialog) => {
    setError("");
    setDialog(next);
    setMobileNav(false);
  };
  const mutate = async (path: string, method: string, body: unknown) => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await request(path, method, body);
      setSnapshot(response);
      const timerTarget = timer.state?.targetMembershipId;
      if (
        timerTarget &&
        !placements(response.data).some(
          (p) =>
            p.membership.id === timerTarget &&
            p.activity.kind === "timed" &&
            isTimed(p.membership),
        )
      ) {
        timer.detachTargets([timerTarget]);
        timer.setOpen(true);
      }
      if (path === "/boards" && method === "POST") {
        const created = response.data.boards[response.data.boards.length - 1];
        setBoardId(created.id);
        setDate(clampDate(response.today, created));
        navigate("board");
      }
      if (method === "DELETE") {
        if (!response.data.boards.some((b) => b.id === boardId)) {
          const next = response.data.boards[0];
          setBoardId(next?.id ?? "");
          setDate(next ? clampDate(response.today, next) : "");
        }
        setExpanded((current) =>
          current.filter((id) =>
            response.data.memberships
              .flatMap(membershipNodes)
              .some((m) => m.id === id),
          ),
        );
        if (
          view === "activity" &&
          !response.data.activities.some((a) => a.id === editingActivityId)
        )
          navigate(editorReturnView.current);
      }
      setSavedMessage(method === "DELETE" ? "Удалено" : "Сохранено");
      setSaved(true);
      if (savedTimer.current) clearTimeout(savedTimer.current);
      savedTimer.current = setTimeout(() => setSaved(false), 2200);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось сохранить");
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  if (!snapshot)
    return (
      <div className="loading-screen">
        <img src="/favicon.svg" alt="" />
        <h1>Mental</h1>
        {error ? (
          <>
            <p role="alert">{error}</p>
            <button
              className="button primary"
              onClick={() => {
                void load();
              }}
            >
              Попробовать снова
            </button>
          </>
        ) : (
          <p>Готовим ваше пространство…</p>
        )}
      </div>
    );
  const { data, today } = snapshot;
  const editingActivity = data.activities.find(
    (a) => a.id === editingActivityId,
  );
  const editingMembership = data.memberships.find(
    (m) => m.id === editingMembershipId,
  );
  const board = data.boards.find((b) => b.id === boardId) ?? data.boards[0];
  const memberships = data.memberships.filter((m) => m.boardId === board?.id);
  const stats = board ? boardStats(board, data.memberships, today) : null;
  const dailyMemberships = board
    ? memberships.filter((m) => isPlanned(board, m, date))
    : [];
  const dailyValue = (m: BoardActivity) =>
    board ? performanceAt(board, m, date).clean : 0;
  const dailyOverdone =
    board && dailyMemberships.length
      ? (dailyMemberships.reduce(
          (sum, m) => sum + performanceOnDay(board, m, date).overdone,
          0,
        ) /
          dailyMemberships.length) *
        100
      : 0;
  const dailyCompleted = dailyMemberships.filter(
    (m) => dailyValue(m) >= 1,
  ).length;
  const dailyPartial = dailyMemberships.filter(
    (m) => dailyValue(m) > 0 && dailyValue(m) < 1,
  ).length;
  const dayProgress = dailyMemberships.length
    ? (dailyMemberships.reduce((sum, m) => sum + dailyValue(m), 0) /
        dailyMemberships.length) *
      100
    : 0;
  const weekStart = date
    ? addDays(date, -((toDate(date).getUTCDay() + 6) % 7))
    : today;
  const week = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const rows = memberships.filter((m) => {
    const activity = data.activities.find((a) => a.id === m.activityId)!;
    return (
      activityNodes(activity)
        .map((a) => a.title)
        .join(" ")
        .toLocaleLowerCase("ru")
        .includes(search.toLocaleLowerCase("ru")) &&
      (filter === "all" || (board && isPlanned(board, m, date)))
    );
  });
  if (sort !== "order" && board)
    rows.sort((a, b) => {
      const delta =
        activityStats(board, a, today).percent -
        activityStats(board, b, today).percent;
      return sort === "asc" ? delta : -delta;
    });
  function chooseBoard(next: Board) {
    setBoardId(next.id);
    setDate(clampDate(today, next));
    navigate("board");
  }
  const addActivity = (activityId?: string) => {
    setInitialActivityId(activityId);
    openDialog("add-activity");
  };
  const editActivity = (activityId: string) => {
    editorReturnView.current = view === "board" ? "board" : "activities";
    setEditingActivityId(activityId);
    setError("");
    setDialog(null);
    setMobileNav(false);
    setView("activity");
    location.hash = `activity/${activityId}`;
  };
  const beginDelete = (target: DeleteTarget) => {
    setError("");
    setDialog(null);
    setDeleting(target);
  };
  const deletedMembershipIds = deleting
    ? data.memberships
        .filter((m) =>
          deleting.kind === "board"
            ? m.boardId === deleting.id
            : deleting.kind === "activity"
              ? m.activityId === deleting.id
              : m.id === deleting.id,
        )
        .flatMap(membershipNodes)
        .map((m) => m.id)
    : [];
  const timerAffected =
    !!timer.state?.targetMembershipId &&
    deletedMembershipIds.includes(timer.state.targetMembershipId);
  const confirmDelete = async () => {
    if (!deleting) return;
    const resource =
      deleting.kind === "board"
        ? "boards"
        : deleting.kind === "activity"
          ? "activities"
          : "memberships";
    if (await mutate(`/${resource}/${deleting.id}`, "DELETE", undefined)) {
      timer.detachTargets(deletedMembershipIds);
      if (timerAffected) timer.setOpen(true);
      setDeleting(null);
    }
  };
  const dayLabel = date
    ? formatDate(date, { weekday: "long", day: "numeric", month: "long" })
    : "";

  return (
    <FormErrorContext.Provider value={error}>
      <div className="app-shell">
        {mobileNav && (
          <button
            className="nav-backdrop"
            onClick={() => setMobileNav(false)}
            aria-label="Закрыть навигацию"
          />
        )}
        <aside
          className={`sidebar ${mobileNav ? "visible" : ""}`}
          aria-label="Навигация"
        >
          <a className="brand" href="#board" onClick={() => navigate("board")}>
            <img src="/favicon.svg" alt="" />
            <span>
              mental<span className="brand-dot">.</span>
            </span>
          </a>
          <div className="workspace-label">ЛИЧНОЕ ПРОСТРАНСТВО</div>
          <nav className="main-nav">
            <button
              className={view === "board" ? "active" : ""}
              onClick={() => navigate("board")}
            >
              <LayoutGrid size={19} />
              <span>Мои доски</span>
              <span className="nav-count">{data.boards.length}</span>
            </button>
            <button
              className={
                view === "activities" || view === "activity" ? "active" : ""
              }
              onClick={() => navigate("activities")}
            >
              <Layers size={19} />
              <span>Все активности</span>
            </button>
            <button
              className={view === "stats" ? "active" : ""}
              onClick={() => navigate("stats")}
            >
              <BarChart3 size={19} />
              <span>Статистика</span>
            </button>
          </nav>
          <div className="boards-label">
            <span>МОИ ДОСКИ</span>
            <button
              className="icon-button"
              aria-label="Создать доску"
              onClick={() => openDialog("new-board")}
            >
              <Plus size={17} />
            </button>
          </div>
          <nav className="board-nav">
            {data.boards.map((item) => (
              <button
                key={item.id}
                className={
                  board?.id === item.id && view === "board" ? "selected" : ""
                }
                onClick={() => chooseBoard(item)}
              >
                <span
                  className="board-color"
                  style={{ backgroundColor: item.color }}
                />
                <span>{item.title}</span>
                {item.endDate < today && (
                  <span className="archived-mark" title="Завершённый период">
                    <Check size={13} />
                  </span>
                )}
              </button>
            ))}
          </nav>
          <button className="new-board" onClick={() => openDialog("new-board")}>
            <Plus size={16} />
            Новая доска
          </button>
          <div className="sidebar-bottom">
            <div className="rhythm-card">
              <div className="rhythm-art" aria-hidden="true">
                <Leaf size={31} strokeWidth={1.2} />
                <span />
                <span />
              </div>
              <strong>У каждого свой ритм</strong>
              <p>
                Маленькие шаги каждый день
                <br />
                складываются в большие перемены.
              </p>
            </div>
            <div className="profile">
              <span className="avatar">
                {user.name.slice(0, 1).toLocaleUpperCase("ru")}
              </span>
              <span>
                <strong title={user.name}>{user.name}</strong>
                <small title={user.email}>{user.email}</small>
              </span>
              <button
                className="icon-button"
                aria-label="Выйти из аккаунта"
                onClick={async () => {
                  timer.pause();
                  if (!(await signOut()))
                    setError(
                      "Не удалось выйти из аккаунта. Попробуйте ещё раз.",
                    );
                }}
              >
                <LogOut size={18} />
              </button>
            </div>
          </div>
        </aside>
        <div className="main-shell">
          <header className="topbar">
            <div className="breadcrumb">
              <button
                className="icon-button menu-button"
                aria-label="Открыть навигацию"
                aria-expanded={mobileNav}
                onClick={() => setMobileNav(!mobileNav)}
              >
                <Menu size={21} />
              </button>
              <span>Моё пространство</span>
              <ChevronRight size={14} />
              <strong>
                {view === "board"
                  ? "Мои доски"
                  : view === "activities"
                    ? "Все активности"
                    : view === "activity"
                      ? "Редактирование активности"
                      : "Статистика"}
              </strong>
            </div>
            <div className="topbar-right">
              <span className="save-state" aria-live="polite">
                {busy ? (
                  "Сохраняем…"
                ) : saved ? (
                  <>
                    <Check size={14} />
                    {savedMessage}
                  </>
                ) : null}
              </span>
              <span className="today-top">
                <CalendarDays size={16} />
                {formatDate(today, {
                  day: "numeric",
                  month: "long",
                  year: "numeric",
                })}
              </span>
              <button
                className="icon-button"
                aria-label="Помощь"
                onClick={() => openDialog("about")}
              >
                <CircleHelp size={19} />
              </button>
            </div>
          </header>
          <main className="main-content">
            {error && !dialog && (
              <div className="error-banner" role="alert">
                <span>{error}</span>
                <button
                  className="icon-button"
                  aria-label="Закрыть ошибку"
                  onClick={() => setError("")}
                >
                  <X size={17} />
                </button>
              </div>
            )}
            {view === "board" && board && stats && (
              <>
                <div className="page-heading">
                  <div>
                    <span className="eyebrow">
                      <span style={{ backgroundColor: board.color }} />
                      ВАШ ЛИЧНЫЙ ПЛАН
                    </span>
                    <h1>{board.title}</h1>
                    <p>
                      {board.description ||
                        "Выберите то, чему хочется уделить внимание."}
                    </p>
                  </div>
                  <div className="heading-actions">
                    <button
                      className="button settings-button"
                      onClick={() => openDialog("edit-board")}
                      aria-label="Настройки доски"
                    >
                      <Settings2 size={18} />
                    </button>
                    <button
                      className="button primary"
                      onClick={() => addActivity()}
                    >
                      <Plus size={18} />
                      <span>Добавить активность</span>
                    </button>
                  </div>
                </div>
                <section className="board-overview" aria-label="Прогресс доски">
                  <div className="day-overview">
                    <div
                      className="day-ring"
                      style={
                        {
                          "--progress": `${dayProgress}%`,
                        } as React.CSSProperties
                      }
                    >
                      <span>
                        <Sparkles size={22} strokeWidth={1.5} />
                      </span>
                    </div>
                    <div>
                      <span className="overview-label">
                        {date === today
                          ? "Ваш сегодняшний день"
                          : formatDate(date, { day: "numeric", month: "long" })}
                      </span>
                      <h2>
                        {dailyCompleted}{" "}
                        <span>из {dailyMemberships.length} выполнено</span>
                      </h2>
                      <p>
                        {dailyMemberships.length === 0
                          ? "Свободный день — можно выдохнуть"
                          : dayProgress >= 100
                            ? "Всё готово. Вы отлично потрудились!"
                            : dailyPartial
                              ? `${dailyPartial} в процессе. Продолжайте в своём ритме.`
                              : "Каждый небольшой шаг имеет значение"}
                      </p>
                      {dailyOverdone > 0 && (
                        <p className="overdone-text">
                          Перевыполнено за день: +{percent(dailyOverdone)}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="period-overview">
                    <div className="period-summary">
                      <span>
                        <CalendarDays size={15} />
                        {formatDate(board.startDate)} —{" "}
                        {formatDate(board.endDate, {
                          day: "numeric",
                          month: "short",
                          year: "numeric",
                        })}
                      </span>
                      <strong>
                        {percent(stats.percent)}
                        <small>за весь период</small>
                      </strong>
                    </div>
                    <ProgressBar
                      value={stats.percent}
                      expected={stats.expectedPercent}
                      label="Общий прогресс доски"
                    />
                    <p className="period-overdone">
                      Перевыполнено:{" "}
                      <strong>+{percent(stats.overdonePercent)}</strong>
                      <span>
                        Чистый + перевыполнение: {percent(stats.totalPercent)}
                      </span>
                    </p>
                    <div className="period-bottom">
                      <span>
                        {number(stats.completed)} из {stats.planned}{" "}
                        запланированных выполнений
                      </span>
                      <button
                        className="text-button"
                        onClick={() => navigate("stats")}
                      >
                        Подробнее
                      </button>
                    </div>
                  </div>
                </section>
                <section className="day-planner" aria-label="План на день">
                  <div className="planner-top">
                    <div>
                      <h2 className="date-heading">{dayLabel}</h2>
                      <span className="date-subtitle">
                        {date === today
                          ? "Хороший день для маленького шага"
                          : date > today
                            ? "Планируйте свой день заранее"
                            : "История вашего движения вперёд"}
                      </span>
                    </div>
                    <div className="date-controls">
                      <button
                        className="button secondary small"
                        onClick={() => setDate(clampDate(today, board))}
                      >
                        Сегодня
                      </button>
                      <label className="date-picker" title="Выбрать дату">
                        <CalendarDays size={18} />
                        <input
                          type="date"
                          aria-label="Дата просмотра"
                          min={board.startDate}
                          max={board.endDate}
                          value={date}
                          onChange={(e) => {
                            if (e.target.value)
                              setDate(clampDate(e.target.value, board));
                          }}
                        />
                      </label>
                    </div>
                  </div>
                  <div className="week-strip">
                    <button
                      className="icon-button week-arrow"
                      aria-label="Предыдущая неделя"
                      disabled={weekStart <= board.startDate}
                      onClick={() =>
                        setDate(clampDate(addDays(date, -7), board))
                      }
                    >
                      <ChevronLeft size={19} />
                    </button>
                    {week.map((day) => {
                      const outside =
                        day < board.startDate || day > board.endDate;
                      const scheduled = memberships.filter((m) =>
                        isPlanned(board, m, day),
                      );
                      const allDone =
                        scheduled.length > 0 &&
                        scheduled.every(
                          (m) => (progressAt(board, m, day)?.value ?? 0) >= 1,
                        );
                      return (
                        <button
                          key={day}
                          disabled={outside}
                          className={`week-day ${day === date ? "selected" : ""} ${day === today ? "is-today" : ""}`}
                          onClick={() => setDate(day)}
                          aria-pressed={day === date}
                          aria-label={formatDate(day, {
                            weekday: "long",
                            day: "numeric",
                            month: "long",
                          })}
                        >
                          <span>{formatDate(day, { weekday: "short" })}</span>
                          <strong>{toDate(day).getUTCDate()}</strong>
                          <small>
                            {allDone ? (
                              <Check size={12} />
                            ) : day === today ? (
                              "сегодня"
                            ) : (
                              "\u00a0"
                            )}
                          </small>
                        </button>
                      );
                    })}
                    <button
                      className="icon-button week-arrow"
                      aria-label="Следующая неделя"
                      disabled={week[6] >= board.endDate}
                      onClick={() =>
                        setDate(clampDate(addDays(date, 7), board))
                      }
                    >
                      <ChevronRight size={19} />
                    </button>
                  </div>
                </section>
                <section
                  className="activity-section"
                  aria-label="Активности доски"
                >
                  <div className="list-toolbar">
                    <div className="tabs">
                      <button
                        className={filter === "all" ? "active" : ""}
                        onClick={() => setFilter("all")}
                      >
                        Все активности <span>{memberships.length}</span>
                      </button>
                      <button
                        className={filter === "day" ? "active" : ""}
                        onClick={() => setFilter("day")}
                      >
                        На этот день <span>{dailyMemberships.length}</span>
                      </button>
                    </div>
                    <div className="list-tools">
                      <div className="search-box compact">
                        <Search size={16} />
                        <input
                          aria-label="Поиск активностей на доске"
                          placeholder="Поиск"
                          value={search}
                          onChange={(e) => setSearch(e.target.value)}
                        />
                      </div>
                      <label className="sort-control">
                        <ArrowDownWideNarrow size={16} />
                        <select
                          aria-label="Сортировка активностей"
                          value={sort}
                          onChange={(e) => setSort(e.target.value)}
                        >
                          <option value="order">По порядку</option>
                          <option value="desc">Прогресс: выше</option>
                          <option value="asc">Прогресс: ниже</option>
                        </select>
                      </label>
                    </div>
                  </div>
                  <div className="activity-list">
                    {rows.map((membership) => (
                      <ActivityRow
                        key={membership.id}
                        activity={
                          data.activities.find(
                            (a) => a.id === membership.activityId,
                          )!
                        }
                        membership={membership}
                        board={board}
                        date={date}
                        today={today}
                        busy={busy}
                        mutate={mutate}
                        timer={timer}
                        editPlacement={() => {
                          setEditingMembershipId(membership.id);
                          openDialog("edit-membership");
                        }}
                        editActivity={() => editActivity(membership.activityId)}
                        expandedIds={expanded}
                        toggle={(membershipId) =>
                          setExpanded((current) =>
                            current.includes(membershipId)
                              ? current.filter((id) => id !== membershipId)
                              : [...current, membershipId],
                          )
                        }
                      />
                    ))}
                    {!rows.length && (
                      <div className="empty-state">
                        <Leaf size={30} />
                        <h3>
                          {search
                            ? "Ничего не нашлось"
                            : memberships.length
                              ? "На этот день планов нет"
                              : "Место для нового начала"}
                        </h3>
                        <p>
                          {search
                            ? "Попробуйте другое название."
                            : memberships.length
                              ? "Посмотрите все активности или выберите другую дату."
                              : "Добавьте первую активность и начните с небольшого шага."}
                        </p>
                      </div>
                    )}
                  </div>
                  <button className="add-row" onClick={() => addActivity()}>
                    <Plus size={18} />
                    Добавить активность на доску
                  </button>
                </section>
                <div className="board-footnote">
                  <Leaf size={15} />
                  <span>Регулярность важнее идеального результата.</span>
                  <span className="progress-explanation">
                    Метка на шкале — ожидаемый прогресс к сегодняшнему дню
                  </span>
                </div>
              </>
            )}
            {view === "board" && !board && (
              <div className="empty-state">
                <h1>Создайте свою первую доску</h1>
                <button
                  className="button primary"
                  onClick={() => openDialog("new-board")}
                >
                  Новая доска
                </button>
              </div>
            )}
            {view === "activities" && (
              <>
                <div className="page-heading">
                  <div>
                    <span className="eyebrow">ВАША КОЛЛЕКЦИЯ</span>
                    <h1>Все активности</h1>
                    <p>
                      То, чему хочется уделять время. Соберите свою систему.
                    </p>
                  </div>
                  <button
                    className="button primary"
                    onClick={() => openDialog("new-activity")}
                  >
                    <Plus size={18} />
                    Новая активность
                  </button>
                </div>
                <div className="library-toolbar">
                  <span>{data.activities.length} активностей в библиотеке</span>
                  <div className="search-box">
                    <Search size={17} />
                    <input
                      aria-label="Поиск в библиотеке"
                      placeholder="Найти активность"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                  </div>
                </div>
                <div className="library-grid">
                  {data.activities
                    .filter((a) =>
                      `${a.title} ${a.category}`
                        .toLowerCase()
                        .includes(search.toLowerCase()),
                    )
                    .map((activity) => {
                      const count = data.memberships.filter(
                        (m) => m.activityId === activity.id,
                      ).length;
                      const addedToAllBoards =
                        data.boards.length > 0 && count === data.boards.length;
                      return (
                        <article className="library-card" key={activity.id}>
                          <div className="library-card-top">
                            <ActivityGlyph icon={activity.icon} />
                            <span className="category-tag">
                              {activity.category}
                            </span>
                          </div>
                          <h2>{activity.title}</h2>
                          <p>{activity.description}</p>
                          <div className="library-actions">
                            <button
                              className="text-button library-edit"
                              onClick={() => editActivity(activity.id)}
                            >
                              <Pencil size={16} />
                              Редактировать
                            </button>
                            <button
                              className="text-button danger-text"
                              disabled={busy}
                              aria-label={`Удалить активность: ${activity.title}`}
                              onClick={() =>
                                beginDelete({
                                  kind: "activity",
                                  id: activity.id,
                                })
                              }
                            >
                              <Trash2 size={16} />
                              Удалить
                            </button>
                          </div>
                          <div className="library-card-bottom">
                            <span>
                              {activity.kind === "group"
                                ? `${activity.children?.length ?? 0} подактивности · `
                                : activity.kind === "composite"
                                  ? `${activity.subtasks.length} шага · `
                                  : activity.kind === "timed"
                                    ? "Учёт времени · "
                                    : activity.kind === "quantity"
                                      ? "По количеству · "
                                      : ""}
                              На досках: {count}
                            </span>
                            <button
                              className={`button small ${addedToAllBoards ? "added-button" : "secondary"}`}
                              disabled={!board || addedToAllBoards}
                              onClick={() => addActivity(activity.id)}
                            >
                              {addedToAllBoards ? (
                                <>
                                  <Check size={15} />
                                  {data.boards.length === 1
                                    ? "На доске"
                                    : "На всех досках"}
                                </>
                              ) : (
                                <>
                                  <Plus size={15} />
                                  На доску
                                </>
                              )}
                            </button>
                          </div>
                        </article>
                      );
                    })}
                </div>
                {!data.activities.some((a) =>
                  `${a.title} ${a.category}`
                    .toLowerCase()
                    .includes(search.toLowerCase()),
                ) && (
                  <div className="empty-state">
                    <Search size={28} />
                    <h3>Активности не найдены</h3>
                    <p>Попробуйте другое название или создайте новую.</p>
                  </div>
                )}
                <p className="library-note">
                  {board
                    ? "Нажмите «На доску», затем выберите доску и расписание для активности."
                    : "Создайте доску, чтобы добавить в неё активности."}
                </p>
              </>
            )}
            {view === "activity" && (
              <>
                <div className="page-heading">
                  <div>
                    <span className="eyebrow">ВАША КОЛЛЕКЦИЯ</span>
                    <h1>Редактировать активность</h1>
                    <p>{editingActivity?.title ?? "Активность не найдена"}</p>
                  </div>
                  <div className="heading-actions">
                    {editingActivity && (
                      <button
                        className="button danger-secondary"
                        disabled={busy}
                        onClick={() =>
                          beginDelete({
                            kind: "activity",
                            id: editingActivity.id,
                          })
                        }
                      >
                        <Trash2 size={16} />
                        Удалить активность
                      </button>
                    )}
                    <button
                      className="button secondary"
                      onClick={() => navigate(editorReturnView.current)}
                    >
                      <ChevronLeft size={17} />
                      {editorReturnView.current === "board"
                        ? "Назад к доске"
                        : "Ко всем активностям"}
                    </button>
                  </div>
                </div>
                {editingActivity ? (
                  <section className="activity-editor-panel">
                    <ActivityForm
                      key={editingActivity.id}
                      activity={editingActivity}
                      standalone
                      hasProgress={data.memberships.some(
                        (m) =>
                          m.activityId === editingActivity.id &&
                          hasMembershipProgress(m),
                      )}
                      submit={mutate}
                      busy={busy}
                      close={() => navigate(editorReturnView.current)}
                    />
                  </section>
                ) : (
                  <div className="empty-state">
                    <p>
                      Проверьте ссылку или выберите активность в библиотеке.
                    </p>
                  </div>
                )}
              </>
            )}
            {view === "stats" && (
              <Statistics
                data={data}
                today={today}
                board={board}
                setBoard={(next) => {
                  setBoardId(next.id);
                  setDate(clampDate(today, next));
                }}
              />
            )}
          </main>
        </div>
        <TimerWidget
          timer={timer}
          data={data}
          busy={busy}
          error={error}
          submit={mutate}
        />
        {dialog === "new-board" && (
          <BoardForm
            today={today}
            submit={mutate}
            busy={busy}
            close={() => setDialog(null)}
          />
        )}
        {dialog === "edit-board" && board && (
          <BoardForm
            board={board}
            remove={() => beginDelete({ kind: "board", id: board.id })}
            today={today}
            submit={async (path, method, body) => {
              const success = await mutate(path, method, body);
              if (success) {
                const dates = body as Board;
                setDate((current) => clampDate(current, dates));
              }
              return success;
            }}
            busy={busy}
            close={() => setDialog(null)}
          />
        )}
        {dialog === "new-activity" && (
          <ActivityForm
            submit={mutate}
            busy={busy}
            close={() => {
              setDialog(null);
              navigate("activities");
            }}
          />
        )}
        {dialog === "add-activity" && board && (
          <AddActivityForm
            data={data}
            initialBoardId={view === "board" ? board.id : undefined}
            today={today}
            initialActivityId={initialActivityId}
            submit={mutate}
            busy={busy}
            close={() => setDialog(null)}
            create={() => openDialog("new-activity")}
          />
        )}
        {dialog === "edit-membership" && editingMembership && (
          <AddActivityForm
            key={editingMembership.id}
            data={data}
            membership={editingMembership}
            remove={() =>
              beginDelete({ kind: "membership", id: editingMembership.id })
            }
            today={today}
            submit={mutate}
            busy={busy}
            close={() => setDialog(null)}
            create={() => openDialog("new-activity")}
          />
        )}
        {deleting && (
          <DeleteConfirmation
            target={deleting}
            data={data}
            busy={busy}
            timerAffected={timerAffected}
            close={() => {
              setDeleting(null);
              setError("");
            }}
            confirm={confirmDelete}
          />
        )}
        {dialog === "about" && (
          <Modal
            title="Небольшие шаги, каждый день"
            onClose={() => setDialog(null)}
          >
            <div className="about-body">
              <img src="/favicon.svg" alt="" />
              <p>
                Mental помогает собирать активности в доски на определённый
                период и замечать свой прогресс.
              </p>
              <ul>
                <li>Отмечайте выполнение за выбранный день.</li>
                <li>Раскрывайте активности, чтобы увидеть шаги и заметки.</li>
                <li>Добавляйте одну активность на разные доски.</li>
                <li>Сравнивайте результат с планом в статистике.</li>
              </ul>
              <p className="field-hint">
                Ваши доски и активности доступны только в вашем аккаунте.
                Составные активности учитываются пропорционально выполненным
                шагам.
              </p>
              <button
                className="button primary"
                onClick={() => setDialog(null)}
              >
                Понятно
              </button>
            </div>
          </Modal>
        )}
      </div>
    </FormErrorContext.Provider>
  );
}

function Statistics({
  data,
  today,
  board,
  setBoard,
}: {
  data: AppData;
  today: string;
  board?: Board;
  setBoard: (board: Board) => void;
}) {
  if (!board)
    return (
      <div className="empty-state">
        <h1>Здесь появится ваш прогресс</h1>
        <p>Создайте первую доску и добавьте активности.</p>
      </div>
    );
  const memberships = data.memberships.filter((m) => m.boardId === board.id);
  const stats = boardStats(board, memberships, today);
  const dates = dateRange(
    board.startDate,
    board.endDate < today
      ? board.endDate
      : today < board.startDate
        ? board.startDate
        : today,
  );
  const displayDates = dates.slice(-91);
  const maxPerDay = Math.max(1, memberships.length);
  const activeDays = dates.filter((day) =>
    memberships.some((m) => progressOnDay(board, m, day) > 0),
  ).length;
  return (
    <>
      <div className="page-heading">
        <div>
          <span className="eyebrow">ПОСМОТРИТЕ, ЧТО ПОЛУЧИЛОСЬ</span>
          <h1>Ваш прогресс</h1>
          <p>Каждый шаг оставляет след. Здесь виден весь путь.</p>
        </div>
        <label className="board-select">
          <LayoutGrid size={18} />
          <select
            aria-label="Доска для статистики"
            value={board.id}
            onChange={(e) =>
              setBoard(data.boards.find((b) => b.id === e.target.value)!)
            }
          >
            {data.boards.map((b) => (
              <option key={b.id} value={b.id}>
                {b.title}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="stats-summary">
        <article>
          <span className="stat-icon">
            <Target size={21} />
          </span>
          <span>Чистый результат</span>
          <strong>{percent(stats.percent)}</strong>
          <small>По плану к сегодня: {percent(stats.expectedPercent)}</small>
        </article>
        <article>
          <span className="stat-icon amber">
            <Flame size={21} />
          </span>
          <span>Лучшая серия</span>
          <strong>
            {stats.bestStreak}
            <em>выполнений подряд</em>
          </strong>
          <small>Для повторяющихся активностей</small>
        </article>
        <article>
          <span className="stat-icon lavender">
            <CalendarDays size={21} />
          </span>
          <span>Дни с активностью</span>
          <strong>
            {activeDays}
            <em>из {dates.filter((d) => d <= today).length} прошедших</em>
          </strong>
          <small>Включая частичное выполнение</small>
        </article>
      </div>
      <ResultCharts
        key={board.id}
        board={board}
        memberships={data.memberships}
        today={today}
      />
      <section className="stats-panel">
        <div className="section-heading">
          <div>
            <h2>Карта регулярности</h2>
            <p>
              {formatDate(board.startDate)} —{" "}
              {formatDate(board.endDate, {
                day: "numeric",
                month: "long",
                year: "numeric",
              })}
            </p>
          </div>
          <Leaf size={24} />
        </div>
        <div className="heatmap" role="group" aria-label="Выполнение по дням">
          {displayDates.map((day) => {
            const total =
              day <= today
                ? memberships.reduce(
                    (sum, m) => sum + progressOnDay(board, m, day),
                    0,
                  )
                : 0;
            const level = Math.min(4, Math.ceil((total / maxPerDay) * 4));
            return (
              <div
                key={day}
                className={`heatmap-cell level-${level}`}
                tabIndex={0}
                title={`${formatDate(day)}: ${number(total)} выполнений`}
                aria-label={`${formatDate(day)}: ${number(total)} выполнений`}
              >
                <span>{toDate(day).getUTCDate()}</span>
              </div>
            );
          })}
        </div>
        <div className="heatmap-legend">
          <span>
            {dates.length > 91
              ? "Последние 91 день периода"
              : "Каждая клетка — один день"}
          </span>
          <div>
            <span>Меньше</span>
            {[0, 1, 2, 3, 4].map((level) => (
              <i key={level} className={`level-${level}`} />
            ))}
            <span>Больше</span>
          </div>
        </div>
      </section>
      <section className="stats-panel">
        <div className="section-heading">
          <div>
            <h2>По каждой активности</h2>
            <p>Результаты рассчитываются отдельно для выбранной доски.</p>
          </div>
        </div>
        <div className="stats-table">
          <div className="stats-table-head with-overdone">
            <span>Активность</span>
            <span>Прогресс периода</span>
            <span>Перевыполнено</span>
            <span>Лучшая серия</span>
            <span>Выполнено</span>
          </div>
          {memberships.map((m) => {
            const activity = data.activities.find(
              (a) => a.id === m.activityId,
            )!;
            const result = activityStats(board, m, today);
            return (
              <div className="stats-table-row with-overdone" key={m.id}>
                <div className="stats-activity">
                  <ActivityGlyph icon={activity.icon} />
                  <span>
                    <strong>{activity.title}</strong>
                    <small>
                      {m.mode === "once"
                        ? "Однократная"
                        : scheduleLabel(m.schedule)}
                    </small>
                  </span>
                </div>
                <div className="stats-progress">
                  <ProgressBar
                    value={result.percent}
                    expected={result.expectedPercent}
                    label={activity.title}
                  />
                  <strong>{percent(result.percent)}</strong>
                </div>
                <span className="table-overdone">
                  +{percent(result.overdonePercent)}
                </span>
                <span className="table-streak">
                  {m.mode === "once" ? (
                    "—"
                  ) : (
                    <>
                      <Flame size={15} />
                      {result.bestStreak}
                    </>
                  )}
                </span>
                <span>
                  {result.counted !== undefined ? (
                    `${number(result.counted)} / ${number(result.targetCount ?? 0)}`
                  ) : result.trackedMs !== undefined ? (
                    `${durationLabel(result.trackedMs)} / ${durationLabel(result.targetMs ?? 0)}`
                  ) : (
                    <>
                      {number(result.totalCompleted)} / {result.planned}
                    </>
                  )}
                </span>
              </div>
            );
          })}
          {!memberships.length && (
            <p className="empty-hint">
              Добавьте активности на эту доску, чтобы увидеть статистику.
            </p>
          )}
        </div>
      </section>
    </>
  );
}
