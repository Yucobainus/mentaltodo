import { Plus, Trash2, ArrowUp, ArrowDown } from "lucide-react";
import type {
  Activity,
  ActivityIcon,
  BoardActivity,
  Category,
} from "../shared/types";
import {
  MAX_ACTIVITY_DEPTH,
  MAX_ACTIVITY_NODES,
  membershipNodes,
} from "../shared/tree";
import { MAX_COUNT } from "../shared/quantity";

export interface ChildDraft {
  key: string;
  id?: string;
  title: string;
  description: string;
  content: string;
  kind: Activity["kind"];
  targetCount: number;
  targetMinutes: number;
  subtasks: { key: string; id?: string; title: string }[];
  children: ChildDraft[];
}
export const childDraft = (activity?: Activity): ChildDraft => ({
  key: activity?.id ?? crypto.randomUUID(),
  id: activity?.id,
  title: activity?.title ?? "",
  description: activity?.description ?? "",
  content: activity?.content ?? "",
  kind: activity?.kind ?? "simple",
  targetCount: activity?.targetCount ?? 10,
  targetMinutes: (activity?.targetSeconds ?? 3600) / 60,
  subtasks: activity?.subtasks.map((s) => ({ ...s, key: s.id })) ?? [],
  children: activity?.children?.map(childDraft) ?? [],
});
export const draftCount = (items: ChildDraft[]): number =>
  items.reduce((sum, item) => sum + 1 + draftCount(item.children), 0);
export const validDrafts = (items: ChildDraft[]): boolean =>
  items.length > 0 &&
  items.length <= 20 &&
  items.every(
    (item) =>
      item.title.trim().length > 0 &&
      (item.kind === "group"
        ? validDrafts(item.children)
        : item.kind === "composite"
          ? item.subtasks.length > 0 &&
            item.subtasks.every((s) => s.title.trim())
          : item.kind === "quantity"
            ? Number.isInteger(item.targetCount) &&
              item.targetCount > 0 &&
              item.targetCount <= MAX_COUNT
            : item.kind === "timed"
              ? Number.isFinite(item.targetMinutes) &&
                item.targetMinutes >= 1 &&
                item.targetMinutes <= 1440
              : true),
  );
export function childPayload(
  item: ChildDraft,
  category: Category,
  icon: ActivityIcon,
): object {
  return {
    ...(item.id ? { id: item.id } : {}),
    title: item.title,
    description: item.description,
    content: item.content,
    category,
    icon,
    kind: item.kind,
    ...(item.kind === "quantity"
      ? { targetCount: item.targetCount }
      : item.kind === "timed"
        ? { targetSeconds: Math.round(item.targetMinutes * 60) }
        : {}),
    subtasks:
      item.kind === "composite"
        ? item.subtasks.map(({ id, title }) => ({ id, title }))
        : [],
    ...(item.kind === "group"
      ? {
          children: item.children.map((child) =>
            childPayload(child, category, icon),
          ),
        }
      : {}),
  };
}
export function changedChildren(
  previous: Activity[] = [],
  drafts: ChildDraft[],
): boolean {
  return (
    previous.length !== drafts.length ||
    drafts.some((draft) => {
      const old = previous.find((a) => a.id === draft.id);
      return (
        !old ||
        old.kind !== draft.kind ||
        (draft.kind === "group"
          ? changedChildren(old.children, draft.children)
          : draft.kind === "composite"
            ? old.subtasks.length !== draft.subtasks.length ||
              old.subtasks.some(
                (s) => !draft.subtasks.some((d) => d.id === s.id),
              )
            : false)
      );
    })
  );
}
export function TreeEditor({
  items,
  change,
  depth = 1,
  total,
}: {
  items: ChildDraft[];
  change: (items: ChildDraft[]) => void;
  depth?: number;
  total: number;
}) {
  function update(index: number, patch: Partial<ChildDraft>) {
    change(
      items.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    );
  }
  function move(index: number, offset: number) {
    const next = [...items];
    [next[index], next[index + offset]] = [next[index + offset], next[index]];
    change(next);
  }
  return (
    <div className="tree-editor">
      {items.map((item, index) => (
        <details className="child-editor" key={item.key} open>
          <summary>{item.title || `Подактивность ${index + 1}`}</summary>
          <div className="child-editor-body">
            <div className="child-editor-actions">
              <button
                type="button"
                className="icon-button"
                disabled={index === 0}
                aria-label={`Поднять подактивность ${index + 1}`}
                onClick={() => move(index, -1)}
              >
                <ArrowUp size={16} />
              </button>
              <button
                type="button"
                className="icon-button"
                disabled={index === items.length - 1}
                aria-label={`Опустить подактивность ${index + 1}`}
                onClick={() => move(index, 1)}
              >
                <ArrowDown size={16} />
              </button>
              <button
                type="button"
                className="text-button danger-text"
                aria-label={`Удалить подактивность ${item.title || index + 1}`}
                onClick={() => change(items.filter((_, i) => i !== index))}
              >
                <Trash2 size={15} />
                Убрать
              </button>
            </div>
            <label>
              Название подактивности
              <input
                required
                maxLength={120}
                value={item.title}
                onChange={(event) =>
                  update(index, { title: event.target.value })
                }
              />
            </label>
            <label>
              Тип подактивности
              <select
                value={item.kind}
                onChange={(event) =>
                  update(index, {
                    kind: event.target.value as Activity["kind"],
                  })
                }
              >
                <option value="simple">Выполнено / не выполнено</option>
                <option value="quantity">По количеству</option>
                <option value="timed">С учётом времени</option>
                <option value="composite">Чек-лист</option>
                {depth < MAX_ACTIVITY_DEPTH && (
                  <option value="group">Группа подактивностей</option>
                )}
              </select>
            </label>
            {item.kind === "quantity" && (
              <label>
                Количество за выполнение
                <input
                  type="number"
                  required
                  min={1}
                  max={MAX_COUNT}
                  step={1}
                  value={item.targetCount}
                  onChange={(event) =>
                    update(index, { targetCount: Number(event.target.value) })
                  }
                />
              </label>
            )}
            {item.kind === "timed" && (
              <label>
                Цель за выполнение, минут
                <input
                  type="number"
                  required
                  min={1}
                  max={1440}
                  step={1}
                  value={item.targetMinutes}
                  onChange={(event) =>
                    update(index, { targetMinutes: Number(event.target.value) })
                  }
                />
              </label>
            )}
            <label>
              Описание подактивности
              <textarea
                maxLength={2000}
                rows={2}
                value={item.description}
                onChange={(event) =>
                  update(index, { description: event.target.value })
                }
              />
            </label>
            {item.kind === "composite" && (
              <div className="child-steps">
                {item.subtasks.map((step, stepIndex) => (
                  <div className="child-step" key={step.key}>
                    <input
                      required
                      aria-label={`Шаг ${stepIndex + 1}: ${item.title}`}
                      maxLength={120}
                      value={step.title}
                      onChange={(event) =>
                        update(index, {
                          subtasks: item.subtasks.map((s, i) =>
                            i === stepIndex
                              ? { ...s, title: event.target.value }
                              : s,
                          ),
                        })
                      }
                    />
                    <button
                      type="button"
                      className="icon-button danger-text"
                      aria-label={`Удалить шаг ${stepIndex + 1}: ${item.title}`}
                      onClick={() =>
                        update(index, {
                          subtasks: item.subtasks.filter(
                            (_, i) => i !== stepIndex,
                          ),
                        })
                      }
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  className="text-button"
                  disabled={item.subtasks.length >= 20}
                  onClick={() =>
                    update(index, {
                      subtasks: [
                        ...item.subtasks,
                        { key: crypto.randomUUID(), title: "" },
                      ],
                    })
                  }
                >
                  <Plus size={15} />
                  Добавить шаг
                </button>
              </div>
            )}
            {item.kind === "group" && (
              <TreeEditor
                items={item.children}
                change={(children) => update(index, { children })}
                depth={depth + 1}
                total={total}
              />
            )}
          </div>
        </details>
      ))}
      <button
        className="button secondary small"
        type="button"
        disabled={items.length >= 20 || total >= MAX_ACTIVITY_NODES - 1}
        onClick={() => change([...items, childDraft()])}
      >
        <Plus size={15} />
        Добавить подактивность
      </button>
    </div>
  );
}
export function goalNodes(
  activity?: Activity,
  prefix = "",
): { activity: Activity; path: string }[] {
  if (!activity) return [];
  const path = prefix ? `${prefix} / ${activity.title}` : activity.title;
  return activity.kind === "group"
    ? (activity.children ?? []).flatMap((a) => goalNodes(a, path))
    : ["timed", "quantity"].includes(activity.kind)
      ? [{ activity, path }]
      : [];
}
export function defaultChildGoals(
  activity?: Activity,
  membership?: BoardActivity,
) {
  const memberships = membership ? membershipNodes(membership) : [];
  return Object.fromEntries(
    goalNodes(activity).map(({ activity: child }) => {
      const m = memberships.find((node) => node.activityId === child.id);
      return [
        child.id,
        child.kind === "timed"
          ? (m?.targetSeconds ?? child.targetSeconds ?? 3600) / 60
          : (m?.targetCount ?? child.targetCount ?? 10),
      ];
    }),
  );
}
export function validChildGoals(
  activity: Activity | undefined,
  values: Record<string, number>,
) {
  return goalNodes(activity).every(
    ({ activity: child }) =>
      Number.isFinite(values[child.id]) &&
      values[child.id] >= 1 &&
      values[child.id] <= (child.kind === "timed" ? 1440 : MAX_COUNT) &&
      (child.kind !== "quantity" || Number.isInteger(values[child.id])),
  );
}
export function ChildGoals({
  activity,
  values,
  change,
  once,
}: {
  activity: Activity;
  values: Record<string, number>;
  change: (values: Record<string, number>) => void;
  once: boolean;
}) {
  return (
    <fieldset className="child-goals">
      <legend>
        Цели подактивностей{" "}
        {once ? "на весь период" : "на запланированный день"}
      </legend>
      {goalNodes(activity).map(({ activity: child, path }) => (
        <label key={child.id}>
          {path} · {child.kind === "timed" ? "минут" : "количество"}
          <input
            required
            type="number"
            min={1}
            max={child.kind === "timed" ? 1440 : MAX_COUNT}
            step={1}
            value={values[child.id] ?? ""}
            onChange={(event) =>
              change({ ...values, [child.id]: Number(event.target.value) })
            }
          />
        </label>
      ))}
      <p className="field-hint">
        Эти цели действуют только на этой доске. Расписание и режим общие для
        всей группы.
      </p>
    </fieldset>
  );
}
