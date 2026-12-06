import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Activity, BoardActivity } from "../shared/types.js";
import { MAX_COUNT } from "../shared/quantity.js";
import {
  MAX_ACTIVITY_DEPTH,
  MAX_ACTIVITY_NODES,
  activityNodes,
} from "../shared/tree.js";

export interface ActivityDraft
  extends Omit<Activity, "id" | "children" | "subtasks"> {
  id?: string;
  children?: ActivityDraft[];
  subtasks: { id?: string; title: string }[];
}
export class InvalidActivityTree extends Error {}
export function childSchema(depth: number): z.ZodType<ActivityDraft> {
  return z
    .object({
      id: z.string().optional(),
      title: z.string().trim().min(1).max(120),
      description: z.string().trim().max(2000).default(""),
      category: z
        .enum(["Здоровье", "Развитие", "Забота о себе", "Личное"])
        .default("Личное"),
      icon: z
        .enum(["book", "movement", "sun", "moon", "leaf", "code"])
        .default("leaf"),
      kind: z.enum(["simple", "composite", "timed", "quantity", "group"]),
      targetCount: z.number().int().min(1).max(MAX_COUNT).optional(),
      targetSeconds: z.number().int().min(1).max(86400).optional(),
      subtasks: z
        .array(
          z.object({
            id: z.string().optional(),
            title: z.string().trim().min(1).max(120),
          }),
        )
        .max(20)
        .default([]),
      content: z.string().max(5000).default(""),
      children: (depth >= MAX_ACTIVITY_DEPTH
        ? z.array(z.never()).max(0)
        : z.array(childSchema(depth + 1)).max(20)
      ).optional(),
    })
    .refine(
      (value) =>
        value.kind === "group"
          ? !!value.children?.length
          : value.kind === "composite"
            ? !!value.subtasks.length
            : value.kind === "timed"
              ? !!value.targetSeconds
              : value.kind === "quantity"
                ? !!value.targetCount
                : true,
      "Укажите подактивности, шаги или цель выбранного типа",
    );
}
export function normalizeChildren(
  input: ActivityDraft[] | undefined,
  previous: Activity[] = [],
): Activity[] {
  const seen = new Set<string>();
  return (input ?? []).map((node) => {
    const old =
      node.id === undefined
        ? undefined
        : previous.find((child) => child.id === node.id);
    if (node.id !== undefined && (!old || seen.has(node.id)))
      throw new InvalidActivityTree(
        "Неизвестная или повторяющаяся подактивность",
      );
    const id = node.id ?? randomUUID();
    seen.add(id);
    const steps = new Set<string>();
    const subtasks =
      node.kind === "composite"
        ? node.subtasks.map((step) => {
            if (
              step.id !== undefined &&
              (!old?.subtasks.some((s) => s.id === step.id) ||
                steps.has(step.id))
            )
              throw new InvalidActivityTree(
                "Неизвестный или повторяющийся шаг подактивности",
              );
            const stepId = step.id ?? randomUUID();
            steps.add(stepId);
            return { id: stepId, title: step.title };
          })
        : [];
    const activity: Activity = {
      ...old,
      ...node,
      id,
      subtasks,
      children:
        node.kind === "group"
          ? normalizeChildren(node.children, old?.children)
          : old?.children,
    };
    if (activity.children === undefined) delete activity.children;
    return activity;
  });
}
export function validateTreeSize(activity: Activity) {
  if (activityNodes(activity).length > MAX_ACTIVITY_NODES)
    throw new InvalidActivityTree(
      `В активности может быть не более ${MAX_ACTIVITY_NODES} узлов`,
    );
}
function recalculateSteps(
  membership: BoardActivity,
  previous: Activity,
  next: Activity,
) {
  if (next.kind !== "simple" && next.kind !== "composite") return;
  for (const [history, keepZero] of [
    [membership.progress, false],
    [membership.onceProgress ?? {}, true],
  ] as const)
    for (const [date, entry] of Object.entries(history)) {
      const completedSubtasks =
        next.kind === "simple"
          ? []
          : previous.kind === "simple"
            ? entry.value >= 1
              ? next.subtasks.map((s) => s.id)
              : []
            : entry.completedSubtasks.filter((id) =>
                next.subtasks.some((s) => s.id === id),
              );
      const value =
        next.kind === "simple"
          ? entry.value >= 1
            ? 1
            : 0
          : completedSubtasks.length / next.subtasks.length;
      if (!value && !keepZero) delete history[date];
      else history[date] = { value, completedSubtasks };
    }
}
export function syncChildren(
  parent: BoardActivity,
  activity: Activity,
  previous?: Activity,
) {
  if (activity.kind !== "group") return;
  const existing = parent.children ?? [];
  parent.children = (activity.children ?? []).map((child) => {
    const old = previous?.children?.find((a) => a.id === child.id);
    const membership: BoardActivity = existing.find(
      (m) => m.activityId === child.id,
    ) ?? {
      id: randomUUID(),
      boardId: parent.boardId,
      activityId: child.id,
      addedAt: parent.addedAt,
      schedule: parent.schedule,
      mode: parent.mode ?? "repeating",
      progress: {},
      ...(parent.mode === "once" ? { onceProgress: {} } : {}),
    };
    if (old) recalculateSteps(membership, old, child);
    membership.addedAt = parent.addedAt;
    membership.schedule = parent.schedule;
    membership.mode = parent.mode ?? "repeating";
    if (child.kind === "timed") {
      membership.tracking = "time";
      membership.targetSeconds ??= child.targetSeconds!;
    } else if (child.kind === "quantity") {
      membership.tracking = "quantity";
      membership.targetCount ??= child.targetCount!;
    } else if (child.kind === "group") membership.tracking = "group";
    else delete membership.tracking;
    syncChildren(membership, child, old);
    return membership;
  });
}
export const childTargetsSchema = z
  .array(
    z.object({
      activityId: z.string(),
      targetCount: z.number().int().min(1).max(MAX_COUNT).optional(),
      targetSeconds: z.number().int().min(1).max(86400).optional(),
    }),
  )
  .max(MAX_ACTIVITY_NODES)
  .optional();
export function applyChildTargets(
  membership: BoardActivity,
  activity: Activity,
  targets: z.infer<typeof childTargetsSchema>,
) {
  if (!targets?.length) return;
  if (activity.kind !== "group")
    throw new InvalidActivityTree(
      "Цели подактивностей доступны только у группы",
    );
  const seen = new Set<string>();
  function find(
    parent: BoardActivity,
    node: Activity,
    id: string,
  ): { membership: BoardActivity; activity: Activity } | undefined {
    if (node.kind !== "group") return;
    for (const child of node.children ?? []) {
      const childMembership = parent.children?.find(
        (m) => m.activityId === child.id,
      );
      if (!childMembership) continue;
      if (child.id === id)
        return { membership: childMembership, activity: child };
      const nested = find(childMembership, child, id);
      if (nested) return nested;
    }
  }
  for (const target of targets) {
    const node = find(membership, activity, target.activityId);
    if (!node || seen.has(target.activityId))
      throw new InvalidActivityTree(
        "Неизвестная или повторяющаяся цель подактивности",
      );
    seen.add(target.activityId);
    if (
      node.activity.kind === "timed" &&
      target.targetSeconds !== undefined &&
      target.targetCount === undefined
    )
      node.membership.targetSeconds = target.targetSeconds;
    else if (
      node.activity.kind === "quantity" &&
      target.targetCount !== undefined &&
      target.targetSeconds === undefined
    )
      node.membership.targetCount = target.targetCount;
    else
      throw new InvalidActivityTree("Цель не соответствует типу подактивности");
  }
}
