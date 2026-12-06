import { useState, type FormEvent } from "react";
import { Plus, Check, Search, ArrowUp, ArrowDown, Trash2 } from "lucide-react";
import type {
  Activity,
  ActivityIcon,
  AppData,
  Board,
  BoardActivity,
  CompletionMode,
  Schedule,
} from "../shared/types";
import { dateKey, toDate } from "../shared/stats";
import { ActivityGlyph, Modal, weekdays } from "./ui";
import { MAX_COUNT } from "../shared/quantity";
import {
  hasProgress as hasMembershipProgress,
  MAX_ACTIVITY_NODES,
} from "../shared/tree";
import {
  TreeEditor,
  childDraft,
  childPayload,
  changedChildren,
  validDrafts,
  draftCount,
  ChildGoals,
  defaultChildGoals,
  goalNodes,
  validChildGoals,
} from "./tree-editor";

const validCount = (value: number) =>
  Number.isInteger(value) && value >= 1 && value <= MAX_COUNT;
function CountGoal({
  value,
  change,
  label,
}: {
  value: number;
  change: (value: number) => void;
  label: string;
}) {
  return (
    <label>
      {label}
      <input
        type="number"
        required
        min={1}
        max={MAX_COUNT}
        step={1}
        value={value}
        onChange={(e) => change(Number(e.target.value))}
      />
      <span className="field-hint">
        Например, 10 отжиманий. Любое выполненное количество идёт в общий зачёт,
        включая результат сверх дневной цели.
      </span>
    </label>
  );
}

type Submit = (path: string, method: string, body: unknown) => Promise<boolean>;
const colors = ["#31866c", "#d6a04e", "#9291c5", "#cc7b7b", "#528cae"];
export function BoardForm({
  board,
  today,
  submit,
  close,
  busy,
  remove,
}: {
  board?: Board;
  today: string;
  submit: Submit;
  close: () => void;
  busy: boolean;
  remove?: () => void;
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
        {board && remove && (
          <div className="delete-action">
            <button
              className="text-button danger-text"
              type="button"
              disabled={busy}
              onClick={remove}
            >
              <Trash2 size={16} />
              Удалить доску
            </button>
          </div>
        )}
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
  activity,
  standalone = false,
  hasProgress = false,
  submit,
  close,
  busy,
}: {
  activity?: Activity;
  standalone?: boolean;
  hasProgress?: boolean;
  submit: Submit;
  close: () => void;
  busy: boolean;
}) {
  const [title, setTitle] = useState(activity?.title ?? "");
  const [description, setDescription] = useState(activity?.description ?? "");
  const [category, setCategory] = useState<Activity["category"]>(
    activity?.category ?? "Личное",
  );
  const [icon, setIcon] = useState<ActivityIcon>(activity?.icon ?? "leaf");
  const [kind, setKind] = useState<Activity["kind"]>(
    activity?.kind ?? "simple",
  );
  const [targetMinutes, setTargetMinutes] = useState(
    (activity?.targetSeconds ?? 3600) / 60,
  );
  const [targetCount, setTargetCount] = useState(activity?.targetCount ?? 10);
  const [children, setChildren] = useState(
    () => activity?.children?.map(childDraft) ?? [],
  );
  const [subtasks, setSubtasks] = useState("");
  const [steps, setSteps] = useState<
    { id?: string; title: string; key: string }[]
  >(() => activity?.subtasks.map((step) => ({ ...step, key: step.id })) ?? []);
  const [content, setContent] = useState(activity?.content ?? "");
  const [confirmed, setConfirmed] = useState(false);
  const effectiveSteps = kind === "composite" ? steps : [];
  const needsConfirmation =
    !!activity &&
    hasProgress &&
    (kind !== activity.kind ||
      effectiveSteps.length !== activity.subtasks.length ||
      activity.subtasks.some(
        (step) => !effectiveSteps.some((s) => s.id === step.id),
      ) ||
      (kind === "group" && changedChildren(activity.children, children)));
  function moveStep(index: number, offset: number) {
    setSteps((current) => {
      const next = [...current];
      [next[index], next[index + offset]] = [next[index + offset], next[index]];
      return next;
    });
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (
      await submit(
        activity ? `/activities/${activity.id}` : "/activities",
        activity ? "PATCH" : "POST",
        {
          title,
          description,
          category,
          icon,
          kind,
          ...(kind === "group"
            ? {
                children: children.map((child) =>
                  childPayload(child, category, icon),
                ),
              }
            : {}),
          ...(kind === "quantity" ? { targetCount } : {}),
          ...(kind === "timed"
            ? { targetSeconds: Math.round(targetMinutes * 60) }
            : {}),
          subtasks:
            kind === "composite"
              ? activity
                ? steps.map(({ id, title }) => ({ id, title }))
                : subtasks
                    .split("\n")
                    .map((s) => s.trim())
                    .filter(Boolean)
                    .map((title) => ({ title }))
              : [],
          content,
          ...(activity ? { confirmProgressChange: confirmed } : {}),
        },
      )
    )
      close();
  }
  const form = (
    <form className="form-body" onSubmit={save}>
      <p className="form-intro">
        {activity
          ? "Вы редактируете саму активность. Название, описание и шаги изменятся на всех досках, куда она добавлена. Расписание каждой доски сохраняется отдельно."
          : "Создайте активность один раз и добавляйте её на разные доски со своим расписанием."}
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
          onChange={(e) => setCategory(e.target.value as Activity["category"])}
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
          <option value="timed">С учётом времени</option>
          <option value="quantity">По количеству</option>
          <option value="group">Группа подактивностей</option>
        </select>
      </label>
      {kind === "group" && (
        <fieldset className="group-editor">
          <legend>Подактивности</legend>
          <p className="field-hint">
            У каждой — свой тип и цель. Прогресс группы равен среднему прогрессу
            её подактивностей. Можно вкладывать группы друг в друга. Здесь
            задаются цели по умолчанию; цели существующей доски меняются в её
            настройках.
          </p>
          <TreeEditor
            items={children}
            change={setChildren}
            total={draftCount(children)}
          />
        </fieldset>
      )}
      {kind === "quantity" && (
        <CountGoal
          value={targetCount}
          change={setTargetCount}
          label="Количество по умолчанию"
        />
      )}
      {kind === "timed" && (
        <label>
          Цель по умолчанию, минут
          <input
            type="number"
            required
            min={1}
            max={1440}
            step={1}
            value={targetMinutes}
            onChange={(e) => setTargetMinutes(Number(e.target.value))}
          />
          <span className="field-hint">
            Цель одного выполнения. При добавлении на доску её можно изменить.
            Любое рабочее время идёт в общий зачёт.
          </span>
        </label>
      )}
      {kind === "composite" && activity && (
        <fieldset className="step-editor">
          <legend>Шаги активности</legend>
          {steps.map((step, index) => (
            <div className="step-editor-row" key={step.key}>
              <input
                aria-label={`Шаг ${index + 1}`}
                required
                maxLength={120}
                value={step.title}
                onChange={(e) =>
                  setSteps((current) =>
                    current.map((s, i) =>
                      i === index ? { ...s, title: e.target.value } : s,
                    ),
                  )
                }
              />
              <button
                type="button"
                className="icon-button"
                disabled={index === 0 || busy}
                aria-label={`Поднять шаг ${index + 1}`}
                onClick={() => moveStep(index, -1)}
              >
                <ArrowUp size={16} />
              </button>
              <button
                type="button"
                className="icon-button"
                disabled={index === steps.length - 1 || busy}
                aria-label={`Опустить шаг ${index + 1}`}
                onClick={() => moveStep(index, 1)}
              >
                <ArrowDown size={16} />
              </button>
              <button
                type="button"
                className="icon-button"
                disabled={busy}
                aria-label={`Удалить шаг ${index + 1}`}
                onClick={() =>
                  setSteps((current) => current.filter((_, i) => i !== index))
                }
              >
                <Trash2 size={16} />
              </button>
            </div>
          ))}
          <button
            type="button"
            className="text-button create-inline"
            disabled={steps.length >= 20 || busy}
            onClick={() =>
              setSteps((current) => [
                ...current,
                { key: crypto.randomUUID(), title: "" },
              ])
            }
          >
            <Plus size={17} />
            Добавить шаг
          </button>
          <p className="field-hint">
            До 20 шагов. Переименование и перестановка сохраняют отметки
            выполнения.
          </p>
        </fieldset>
      )}
      {kind === "composite" && !activity && (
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
      {activity && (
        <label>
          Заметки и материалы
          <textarea
            rows={4}
            maxLength={5000}
            value={content}
            onChange={(e) => setContent(e.target.value)}
          />
        </label>
      )}
      {needsConfirmation && (
        <div className="progress-change-notice">
          <p>
            {kind === "group" || activity?.kind === "group" ? (
              "Изменение структуры пересчитает прогресс группы на всех досках. Удалённые подактивности потеряют свою историю; новые начнутся с нуля. Переименование и перестановка сохраняют результаты. Количества и время сохраняются при смене типа и снова учитываются при возврате к нему."
            ) : kind === "timed" ||
              activity?.kind === "timed" ||
              kind === "quantity" ||
              activity?.kind === "quantity" ? (
              "Смена типа изменит способ расчёта прогресса на всех досках. Сессии времени и сохранённые количества не удаляются и снова доступны при возврате к соответствующему типу. Отметки других типов автоматически в них не превращаются."
            ) : (
              <>
                Изменение типа, добавление или удаление шагов пересчитает
                прогресс на всех досках. Удалённые шаги перестанут учитываться;
                новые начнутся невыполненными. При переходе к простой активности
                частично выполненные дни станут невыполненными, полностью
                выполненные сохранятся. При переходе к составной ранее
                выполненные дни получат все шаги.
              </>
            )}
          </p>
          <label className="confirmation-check">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            Я понимаю и подтверждаю пересчёт прогресса
          </label>
        </div>
      )}
      <footer className="modal-footer">
        <button className="button secondary" type="button" onClick={close}>
          Отмена
        </button>
        <button
          disabled={
            busy ||
            !title.trim() ||
            (kind === "group" &&
              (!validDrafts(children) ||
                draftCount(children) >= MAX_ACTIVITY_NODES)) ||
            (kind === "quantity" && !validCount(targetCount)) ||
            (kind === "timed" &&
              (!Number.isFinite(targetMinutes) ||
                targetMinutes < 1 ||
                targetMinutes > 1440)) ||
            (needsConfirmation && !confirmed) ||
            (kind === "composite" &&
              (activity
                ? !steps.length || steps.some((s) => !s.title.trim())
                : !subtasks.trim()))
          }
          className="button primary"
        >
          {busy
            ? "Сохраняем…"
            : activity
              ? "Сохранить изменения"
              : "Создать активность"}
        </button>
      </footer>
    </form>
  );
  return standalone ? (
    form
  ) : (
    <Modal
      title={activity ? "Редактировать активность" : "Новая активность"}
      onClose={close}
    >
      {form}
    </Modal>
  );
}
export function AddActivityForm({
  data,
  initialBoardId,
  membership,
  today,
  initialActivityId,
  submit,
  close,
  busy,
  create,
  remove,
}: {
  data: AppData;
  initialBoardId?: string;
  membership?: BoardActivity;
  today: string;
  initialActivityId?: string;
  submit: Submit;
  close: () => void;
  busy: boolean;
  create: () => void;
  remove?: () => void;
}) {
  const fixedActivityId = membership?.activityId ?? initialActivityId;
  const [boardId, setBoardId] = useState(
    membership?.boardId ?? initialBoardId ?? "",
  );
  const board = data.boards.find((item) => item.id === boardId);
  const initialActivity = data.activities.find((a) => a.id === fixedActivityId);
  const existing = new Set(
    data.memberships
      .filter((m) => m.boardId === board?.id && m.id !== membership?.id)
      .map((m) => m.activityId),
  );
  const available = data.activities.filter(
    (a) =>
      !existing.has(a.id) && (!fixedActivityId || a.id === fixedActivityId),
  );
  const [activityId, setActivityId] = useState(
    fixedActivityId ?? available[0]?.id ?? "",
  );
  const selectedActivity = data.activities.find((a) => a.id === activityId);
  const [targetMinutes, setTargetMinutes] = useState(
    (membership?.targetSeconds ?? selectedActivity?.targetSeconds ?? 3600) / 60,
  );
  const [targetCount, setTargetCount] = useState(
    membership?.targetCount ?? selectedActivity?.targetCount ?? 10,
  );
  const [childGoals, setChildGoals] = useState(() =>
    defaultChildGoals(selectedActivity, membership),
  );
  const [search, setSearch] = useState("");
  const [schedule, setSchedule] = useState<Schedule>(
    membership?.schedule ?? {
      type: "daily",
      days: [],
      dates: [],
    },
  );
  const [mode, setMode] = useState<CompletionMode>(
    membership?.mode ?? "repeating",
  );
  const [modeConfirmed, setModeConfirmed] = useState(false);
  const needsModeConfirmation =
    !!membership &&
    mode !== (membership.mode ?? "repeating") &&
    hasMembershipProgress(membership);
  const [addedAt, setAddedAt] = useState(
    membership?.addedAt ??
      (board && today < board.startDate
        ? board.startDate
        : board && today > board.endDate
          ? board.endDate
          : today),
  );
  const [customDates, setCustomDates] = useState(
    membership?.schedule.dates.join(", ") ?? "",
  );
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
      if (!fixedActivityId && !nextAvailable.some((a) => a.id === activityId)) {
        setActivityId(nextAvailable[0]?.id ?? "");
        setTargetMinutes((nextAvailable[0]?.targetSeconds ?? 3600) / 60);
        setTargetCount(nextAvailable[0]?.targetCount ?? 10);
        setChildGoals(defaultChildGoals(nextAvailable[0]));
      }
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
      await submit(
        membership
          ? `/memberships/${membership.id}`
          : `/boards/${board.id}/activities`,
        membership ? "PATCH" : "POST",
        {
          ...(!membership ? { activityId } : {}),
          schedule:
            mode === "once"
              ? (membership?.schedule ?? { type: "daily", days: [], dates: [] })
              : planned,
          addedAt,
          mode,
          ...(selectedActivity?.kind === "group"
            ? {
                childTargets: goalNodes(selectedActivity).map(
                  ({ activity: child }) => ({
                    activityId: child.id,
                    ...(child.kind === "timed"
                      ? { targetSeconds: Math.round(childGoals[child.id] * 60) }
                      : { targetCount: childGoals[child.id] }),
                  }),
                ),
              }
            : {}),
          ...(selectedActivity?.kind === "quantity" ? { targetCount } : {}),
          ...(selectedActivity?.kind === "timed"
            ? { targetSeconds: Math.round(targetMinutes * 60) }
            : {}),
          ...(membership ? { confirmModeChange: modeConfirmed } : {}),
        },
      )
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
    <Modal
      title={membership ? "Настройки на этой доске" : "Добавить на доску"}
      onClose={close}
      wide
    >
      <form className="form-body" onSubmit={save}>
        <p className="form-intro">
          {membership
            ? `Настройте режим выполнения и дату начала для «${initialActivity?.title}».`
            : initialActivity
              ? `Выберите доску и настройте выполнение для «${initialActivity.title}».`
              : "Выберите доску, активность и настройте её выполнение."}
        </p>
        <label>
          Доска
          <select
            required
            value={boardId}
            disabled={busy || !!membership}
            onChange={(e) => chooseBoard(e.target.value)}
          >
            <option value="" disabled>
              Выберите доску
            </option>
            {data.boards.map((item) => {
              const added = data.memberships.some(
                (m) =>
                  m.boardId === item.id &&
                  m.activityId === fixedActivityId &&
                  m.id !== membership?.id,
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
                  onChange={() => {
                    setActivityId(activity.id);
                    setTargetMinutes((activity.targetSeconds ?? 3600) / 60);
                    setTargetCount(activity.targetCount ?? 10);
                    setChildGoals(defaultChildGoals(activity));
                  }}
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
        <label>
          Режим выполнения
          <select
            value={mode}
            onChange={(e) => {
              setMode(e.target.value as CompletionMode);
              setModeConfirmed(false);
            }}
          >
            <option value="repeating">Повторяющаяся</option>
            <option value="once">Однократная</option>
          </select>
        </label>
        {selectedActivity?.kind === "group" && (
          <ChildGoals
            activity={selectedActivity}
            values={childGoals}
            change={setChildGoals}
            once={mode === "once"}
          />
        )}
        {selectedActivity?.kind === "quantity" && (
          <CountGoal
            value={targetCount}
            change={setTargetCount}
            label={
              mode === "once"
                ? "Общее количество на доску"
                : "Количество на запланированный день"
            }
          />
        )}
        {selectedActivity?.kind === "timed" && (
          <label>
            {mode === "once"
              ? "Общая цель на доску, минут"
              : "Цель на запланированный день, минут"}
            <input
              type="number"
              required
              min={1}
              max={1440}
              step={1}
              value={targetMinutes}
              onChange={(e) => setTargetMinutes(Number(e.target.value))}
            />
            <span className="field-hint">
              В зачёт идёт всё рабочее время в периоде активности, включая
              небольшие сессии и время сверх дневной цели.
            </span>
          </label>
        )}
        {mode === "once" &&
          selectedActivity?.kind !== "timed" &&
          selectedActivity?.kind !== "group" &&
          selectedActivity?.kind !== "quantity" && (
            <p className="field-hint">
              Один чек-лист на весь период доски. Выполненные шаги сохраняются
              между днями; после завершения активность не возвращается в план
              следующего дня.
            </p>
          )}
        <div
          className={`form-columns ${mode === "once" ? "single-column" : ""}`}
        >
          {mode === "repeating" && (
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
          )}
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
        {mode === "repeating" && schedule.type === "weekly" && (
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
        {mode === "repeating" && schedule.type === "monthly" && (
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
        {mode === "repeating" && schedule.type === "custom" && (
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
        {needsModeConfirmation && (
          <div className="progress-change-notice">
            <p>
              {selectedActivity?.kind === "group"
                ? "Режим изменится у всей группы, включая вложенные подактивности. В однократном режиме шаги, количество и время накапливаются к общей цели периода; в повторяющемся используются цели запланированных дней. История сохраняется."
                : selectedActivity?.kind === "quantity"
                  ? "Сохранённые количества останутся. У повторяющейся активности общая цель равна цели дня × числу запланированных дней; у однократной — одной общей цели на доску. Ежедневные результаты складываются в обоих режимах."
                  : selectedActivity?.kind === "timed"
                    ? "Сохранённое время останется. У повторяющейся активности общая цель равна цели дня × числу запланированных дней; у однократной — одной общей цели на доску."
                    : mode === "once"
                      ? membership?.onceProgress !== undefined
                        ? "Сохранённый однократный чек-лист будет восстановлен. Дневные отметки останутся в истории повторяющегося режима."
                        : "Ранее выполненные шаги будут объединены в один чек-лист. Исходные дневные отметки сохранятся для возврата к повторяющемуся режиму."
                      : "Будут восстановлены дневные отметки повторяющегося режима. Однократный чек-лист сохранится отдельно; его выполнение не переносится на каждый день."}
            </p>
            <label className="confirmation-check">
              <input
                type="checkbox"
                checked={modeConfirmed}
                onChange={(e) => setModeConfirmed(e.target.checked)}
              />
              Подтверждаю смену режима выполнения
            </label>
          </div>
        )}
        <p className="field-hint">
          {membership
            ? "Настройки изменятся только на этой доске. Сохранённые отметки не удаляются; статистика учитывает новое расписание и дату начала."
            : "Прогресс считается с даты начала, отдельно для этой доски."}
        </p>
        {membership && remove && (
          <div className="delete-action">
            <button
              className="text-button danger-text"
              type="button"
              disabled={busy}
              onClick={remove}
            >
              <Trash2 size={16} />
              Убрать с этой доски
            </button>
          </div>
        )}
        <footer className="modal-footer">
          <button className="button secondary" type="button" onClick={close}>
            Отмена
          </button>
          <button
            disabled={
              busy ||
              !board ||
              !activityId ||
              (selectedActivity?.kind === "group" &&
                !validChildGoals(selectedActivity, childGoals)) ||
              (selectedActivity?.kind === "quantity" &&
                !validCount(targetCount)) ||
              (selectedActivity?.kind === "timed" &&
                (!Number.isFinite(targetMinutes) ||
                  targetMinutes < 1 ||
                  targetMinutes > 1440)) ||
              existing.has(activityId) ||
              (needsModeConfirmation && !modeConfirmed) ||
              (mode === "repeating" &&
                ["weekly", "monthly"].includes(schedule.type) &&
                !schedule.days.length)
            }
            className="button primary"
          >
            {busy
              ? "Сохраняем…"
              : membership
                ? "Сохранить настройки"
                : "Добавить на доску"}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
