import { useState, type FormEvent } from "react";
import { Plus, Check, Search } from "lucide-react";
import type {
  Activity,
  ActivityIcon,
  AppData,
  Board,
  Schedule,
} from "../shared/types";
import { dateKey, toDate } from "../shared/stats";
import { ActivityGlyph, Modal, weekdays } from "./ui";

type Submit = (path: string, method: string, body: unknown) => Promise<boolean>;
const colors = ["#31866c", "#d6a04e", "#9291c5", "#cc7b7b", "#528cae"];
export function BoardForm({
  board,
  today,
  submit,
  close,
  busy,
}: {
  board?: Board;
  today: string;
  submit: Submit;
  close: () => void;
  busy: boolean;
}) {
  const [title, setTitle] = useState(board?.title ?? "");
  const [description, setDescription] = useState(board?.description ?? "");
  const [startDate, setStartDate] = useState(board?.startDate ?? today);
  const [endDate, setEndDate] = useState(
    board?.endDate ??
      dateKey(
        new Date(
          Date.UTC(
            toDate(today).getUTCFullYear(),
            toDate(today).getUTCMonth() + 1,
            0,
          ),
        ),
      ),
  );
  const [color, setColor] = useState(board?.color ?? colors[0]);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (
      await submit(
        board ? `/boards/${board.id}` : "/boards",
        board ? "PATCH" : "POST",
        { title, description, startDate, endDate, color },
      )
    )
      close();
  }
  return (
    <Modal title={board ? "Настройки доски" : "Новая доска"} onClose={close}>
      <form onSubmit={save} className="form-body">
        <p className="form-intro">
          Доска — это ваш план на определённый период. Добавьте то, чему хочется
          уделить внимание.
        </p>
        <label>
          Название
          <input
            autoFocus
            required
            maxLength={100}
            placeholder="Например, месяц заботы о себе"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <label>
          Небольшое описание
          <textarea
            rows={2}
            maxLength={500}
            placeholder="Что для вас важно в этом периоде?"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
        <div className="form-columns">
          <label>
            Начало периода
            <input
              required
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
            />
          </label>
          <label>
            Конец периода
            <input
              required
              type="date"
              min={startDate}
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
            />
          </label>
        </div>
        <fieldset>
          <legend>Цвет доски</legend>
          <div className="color-options">
            {colors.map((value) => (
              <button
                key={value}
                type="button"
                className={`color-option ${color === value ? "chosen" : ""}`}
                style={{ backgroundColor: value }}
                aria-label={`Цвет ${value}`}
                aria-pressed={color === value}
                onClick={() => setColor(value)}
              >
                {color === value && <Check size={17} />}
              </button>
            ))}
          </div>
        </fieldset>
        <footer className="modal-footer">
          <button className="button secondary" type="button" onClick={close}>
            Отмена
          </button>
          <button className="button primary" disabled={busy || !title.trim()}>
            {busy ? "Сохраняем…" : board ? "Сохранить" : "Создать доску"}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
export function ActivityForm({
  submit,
  close,
  busy,
}: {
  submit: Submit;
  close: () => void;
  busy: boolean;
}) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState<Activity["category"]>("Личное");
  const [icon, setIcon] = useState<ActivityIcon>("leaf");
  const [kind, setKind] = useState<Activity["kind"]>("simple");
  const [subtasks, setSubtasks] = useState("");
  async function save(event: FormEvent) {
    event.preventDefault();
    if (
      await submit("/activities", "POST", {
        title,
        description,
        category,
        icon,
        kind,
        subtasks:
          kind === "composite"
            ? subtasks
                .split("\n")
                .map((s) => s.trim())
                .filter(Boolean)
                .map((title) => ({ title }))
            : [],
        content: "",
      })
    )
      close();
  }
  return (
    <Modal title="Новая активность" onClose={close}>
      <form className="form-body" onSubmit={save}>
        <p className="form-intro">
          Создайте активность один раз и добавляйте её на разные доски со своим
          расписанием.
        </p>
        <label>
          Название
          <input
            autoFocus
            required
            maxLength={120}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Например, учить английский"
          />
        </label>
        <label>
          Описание
          <textarea
            rows={3}
            maxLength={2000}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Что вы хотите делать и почему?"
          />
        </label>
        <label>
          Категория
          <select
            value={category}
            onChange={(e) =>
              setCategory(e.target.value as Activity["category"])
            }
          >
            {["Здоровье", "Развитие", "Забота о себе", "Личное"].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <fieldset>
          <legend>Иконка</legend>
          <div className="icon-options">
            {(
              [
                "book",
                "sun",
                "movement",
                "code",
                "moon",
                "leaf",
              ] as ActivityIcon[]
            ).map((value) => (
              <button
                type="button"
                key={value}
                aria-label={`Иконка ${value}`}
                aria-pressed={icon === value}
                className={icon === value ? "chosen" : ""}
                onClick={() => setIcon(value)}
              >
                <ActivityGlyph icon={value} />
              </button>
            ))}
          </div>
        </fieldset>
        <label>
          Тип активности
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value as Activity["kind"])}
          >
            <option value="simple">Простая — одна отметка</option>
            <option value="composite">Составная — несколько шагов</option>
          </select>
        </label>
        {kind === "composite" && (
          <label>
            Шаги, каждый с новой строки
            <textarea
              required
              rows={4}
              value={subtasks}
              onChange={(e) => setSubtasks(e.target.value)}
              placeholder={"Стакан воды\nРазминка\nПлан на день"}
            />
            <span className="field-hint">
              Прогресс за день = выполненные шаги / все шаги.
            </span>
          </label>
        )}
        <footer className="modal-footer">
          <button className="button secondary" type="button" onClick={close}>
            Отмена
          </button>
          <button disabled={busy || !title.trim()} className="button primary">
            {busy ? "Сохраняем…" : "Создать активность"}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
export function AddActivityForm({
  data,
  initialBoardId,
  today,
  initialActivityId,
  submit,
  close,
  busy,
  create,
}: {
  data: AppData;
  initialBoardId?: string;
  today: string;
  initialActivityId?: string;
  submit: Submit;
  close: () => void;
  busy: boolean;
  create: () => void;
}) {
  const [boardId, setBoardId] = useState(initialBoardId ?? "");
  const board = data.boards.find((item) => item.id === boardId);
  const initialActivity = data.activities.find((a) => a.id === initialActivityId);
  const existing = new Set(
    data.memberships
      .filter((m) => m.boardId === board?.id)
      .map((m) => m.activityId),
  );
  const available = data.activities.filter(
    (a) =>
      !existing.has(a.id) && (!initialActivityId || a.id === initialActivityId),
  );
  const [activityId, setActivityId] = useState(
    initialActivityId ?? available[0]?.id ?? "",
  );
  const [search, setSearch] = useState("");
  const [schedule, setSchedule] = useState<Schedule>({
    type: "daily",
    days: [],
    dates: [],
  });
  const [addedAt, setAddedAt] = useState(
    board && today < board.startDate
      ? board.startDate
      : board && today > board.endDate
        ? board.endDate
        : today,
  );
  const [customDates, setCustomDates] = useState("");
  function chooseBoard(nextId: string) {
    const next = data.boards.find((item) => item.id === nextId);
    setBoardId(nextId);
    if (next) {
      setAddedAt(
        addedAt < next.startDate
          ? next.startDate
          : addedAt > next.endDate
            ? next.endDate
            : addedAt,
      );
      const nextAvailable = data.activities.filter(
        (a) =>
          !data.memberships.some(
            (m) => m.boardId === next.id && m.activityId === a.id,
          ),
      );
      if (!initialActivityId && !nextAvailable.some((a) => a.id === activityId))
        setActivityId(nextAvailable[0]?.id ?? "");
    }
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!board || !activityId || existing.has(activityId)) return;
    const planned =
      schedule.type === "custom"
        ? { ...schedule, dates: customDates.split(/[\s,;]+/).filter(Boolean) }
        : schedule;
    if (
      await submit(`/boards/${board.id}/activities`, "POST", {
        activityId,
        schedule: planned,
        addedAt,
      })
    )
      close();
  }
  function toggleDay(day: number) {
    setSchedule({
      ...schedule,
      days: schedule.days.includes(day)
        ? schedule.days.filter((d) => d !== day)
        : [...schedule.days, day],
    });
  }
  return (
    <Modal title="Добавить на доску" onClose={close} wide>
      <form className="form-body" onSubmit={save}>
        <p className="form-intro">
          {initialActivity
            ? `Выберите доску и расписание для «${initialActivity.title}».`
            : "Выберите доску, активность и задайте её расписание."}
        </p>
        <label>
          Доска
          <select
            required
            value={boardId}
            disabled={busy}
            onChange={(e) => chooseBoard(e.target.value)}
          >
            <option value="" disabled>
              Выберите доску
            </option>
            {data.boards.map((item) => {
              const added = data.memberships.some(
                (m) => m.boardId === item.id && m.activityId === initialActivityId,
              );
              return (
                <option key={item.id} value={item.id} disabled={added}>
                  {item.title}
                  {added ? " — уже добавлена" : ""}
                </option>
              );
            })}
          </select>
        </label>
        {!initialActivity && (
          <div className="search-box">
            <Search size={17} />
            <input
              aria-label="Найти в библиотеке"
              placeholder="Найти в библиотеке"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        )}
        <div className="activity-picker">
          {available
            .filter((a) => a.title.toLowerCase().includes(search.toLowerCase()))
            .map((activity) => (
              <label
                key={activity.id}
                className={`picker-item ${activityId === activity.id ? "chosen" : ""}`}
              >
                <input
                  type="radio"
                  name="activity"
                  value={activity.id}
                  checked={activityId === activity.id}
                  onChange={() => setActivityId(activity.id)}
                />
                <ActivityGlyph icon={activity.icon} />
                <span>
                  <strong>{activity.title}</strong>
                  <small>{activity.category}</small>
                </span>
                <span className="picker-check">
                  {activityId === activity.id && <Check size={18} />}
                </span>
              </label>
            ))}
          {!available.length && (
            <p className="empty-hint">
              Все активности из библиотеки уже на этой доске.
            </p>
          )}
        </div>
        {!initialActivity && (
          <button
            className="text-button create-inline"
            type="button"
            onClick={create}
          >
            <Plus size={17} />
            Создать новую активность
          </button>
        )}
        <div className="form-columns">
          <label>
            Расписание
            <select
              value={schedule.type}
              onChange={(e) =>
                setSchedule({
                  type: e.target.value as Schedule["type"],
                  days: [],
                  dates: [],
                })
              }
            >
              <option value="daily">Каждый день</option>
              <option value="weekly">По дням недели</option>
              <option value="monthly">По числам месяца</option>
              <option value="custom">В конкретные даты</option>
            </select>
          </label>
          <label>
            Начать с
            <input
              type="date"
              required
              disabled={!board}
              min={board?.startDate}
              max={board?.endDate}
              value={addedAt}
              onChange={(e) => setAddedAt(e.target.value)}
            />
          </label>
        </div>
        {schedule.type === "weekly" && (
          <fieldset>
            <legend>Дни недели</legend>
            <div className="day-options">
              {weekdays.map((day) => (
                <button
                  className={schedule.days.includes(day.value) ? "chosen" : ""}
                  type="button"
                  key={day.value}
                  aria-pressed={schedule.days.includes(day.value)}
                  onClick={() => toggleDay(day.value)}
                >
                  {day.title}
                </button>
              ))}
            </div>
          </fieldset>
        )}
        {schedule.type === "monthly" && (
          <fieldset>
            <legend>Числа месяца</legend>
            <div className="day-options month-options">
              {Array.from({ length: 31 }, (_, i) => i + 1).map((day) => (
                <button
                  className={schedule.days.includes(day) ? "chosen" : ""}
                  key={day}
                  type="button"
                  aria-pressed={schedule.days.includes(day)}
                  onClick={() => toggleDay(day)}
                >
                  {day}
                </button>
              ))}
            </div>
          </fieldset>
        )}
        {schedule.type === "custom" && (
          <label>
            Даты в формате ГГГГ-ММ-ДД
            <textarea
              required
              rows={2}
              value={customDates}
              onChange={(e) => setCustomDates(e.target.value)}
              placeholder="2026-12-10, 2026-12-15"
            />
            <span className="field-hint">
              Разделяйте даты запятыми. Учитываются даты внутри периода доски.
            </span>
          </label>
        )}
        <p className="field-hint">
          Прогресс считается с даты начала, отдельно для этой доски.
        </p>
        <footer className="modal-footer">
          <button className="button secondary" type="button" onClick={close}>
            Отмена
          </button>
          <button
            disabled={
              busy ||
              !board ||
              !activityId ||
              existing.has(activityId) ||
              (["weekly", "monthly"].includes(schedule.type) &&
                !schedule.days.length)
            }
            className="button primary"
          >
            {busy ? "Добавляем…" : "Добавить на доску"}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
