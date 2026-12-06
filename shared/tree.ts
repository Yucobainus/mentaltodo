import type { Activity, AppData, BoardActivity } from "./types.js";

export const MAX_ACTIVITY_DEPTH = 5;
export const MAX_ACTIVITY_NODES = 100;
export const isGroup = (membership: BoardActivity) =>
  membership.tracking === "group";
export function activityNodes(activity: Activity): Activity[] {
  return [activity, ...(activity.children ?? []).flatMap(activityNodes)];
}
export function membershipNodes(membership: BoardActivity): BoardActivity[] {
  return [membership, ...(membership.children ?? []).flatMap(membershipNodes)];
}
export function hasProgress(membership: BoardActivity): boolean {
  return membershipNodes(membership).some(
    (m) =>
      Object.keys(m.progress).length > 0 ||
      Object.keys(m.onceProgress ?? {}).length > 0 ||
      !!m.timeSessions?.length ||
      !!m.repetitions?.length ||
      Object.keys(m.counts ?? {}).length > 0,
  );
}
export interface Placement {
  membership: BoardActivity;
  activity: Activity;
  root: BoardActivity;
  path: string;
}
export function placements(data: AppData): Placement[] {
  const result: Placement[] = [];
  function visit(
    membership: BoardActivity,
    activity: Activity,
    root: BoardActivity,
    path: string,
  ) {
    result.push({ membership, activity, root, path });
    if (activity.kind === "group" && isGroup(membership))
      for (const child of activity.children ?? []) {
        const childMembership = membership.children?.find(
          (m) => m.activityId === child.id,
        );
        if (childMembership)
          visit(childMembership, child, root, `${path} / ${child.title}`);
      }
  }
  for (const membership of data.memberships) {
    const activity = data.activities.find(
      (a) => a.id === membership.activityId,
    );
    if (activity) visit(membership, activity, membership, activity.title);
  }
  return result;
}
export function structureChanged(previous: Activity, next: Activity): boolean {
  if (previous.kind !== next.kind) return true;
  if (next.kind === "composite")
    return (
      previous.subtasks.length !== next.subtasks.length ||
      previous.subtasks.some((s) => !next.subtasks.some((n) => n.id === s.id))
    );
  if (next.kind === "group")
    return (
      (previous.children?.length ?? 0) !== (next.children?.length ?? 0) ||
      (next.children ?? []).some((child) => {
        const old = previous.children?.find((c) => c.id === child.id);
        return !old || structureChanged(old, child);
      })
    );
  return false;
}
