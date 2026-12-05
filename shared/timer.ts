import { splitWorkByDate } from "./time.js";

export type TimerMode = "stopwatch" | "pomodoro";
export interface TimerState {
  version: 1;
  id: string;
  mode: TimerMode;
  status: "running" | "paused" | "stopped";
  targetMembershipId?: string;
  runs: { start: number; end?: number }[];
}
export const FOCUS_MS = 25 * 60 * 1000;
export const BREAK_MS = 5 * 60 * 1000;
const CYCLE_MS = FOCUS_MS + BREAK_MS;
export function beginTimer(
  mode: TimerMode,
  now: number,
  id: string,
  targetMembershipId?: string,
): TimerState {
  return {
    version: 1,
    id,
    mode,
    status: "running",
    targetMembershipId,
    runs: [{ start: now }],
  };
}
export function pauseTimer(state: TimerState, now: number): TimerState {
  if (state.status !== "running") return state;
  return {
    ...state,
    status: "paused",
    runs: state.runs.map((run, i) =>
      i === state.runs.length - 1
        ? { ...run, end: Math.max(run.start, now) }
        : run,
    ),
  };
}
export function resumeTimer(state: TimerState, now: number): TimerState {
  if (state.status !== "paused") return state;
  const latest = state.runs.at(-1)?.end ?? now;
  return {
    ...state,
    status: "running",
    runs: [...state.runs, { start: Math.max(latest, now) }],
  };
}
export function stopTimer(state: TimerState, now: number): TimerState {
  return { ...pauseTimer(state, now), status: "stopped" };
}
export function timerSnapshot(state: TimerState, now: number) {
  const elapsedMs = state.runs.reduce(
    (total, run) => total + Math.max(0, (run.end ?? now) - run.start),
    0,
  );
  const cycleOffset = elapsedMs % CYCLE_MS;
  const onBreak = state.mode === "pomodoro" && cycleOffset >= FOCUS_MS;
  const workMs =
    state.mode === "stopwatch"
      ? elapsedMs
      : Math.floor(elapsedMs / CYCLE_MS) * FOCUS_MS +
        Math.min(cycleOffset, FOCUS_MS);
  return {
    elapsedMs,
    workMs,
    onBreak,
    remainingMs:
      state.mode === "stopwatch"
        ? 0
        : onBreak
          ? CYCLE_MS - cycleOffset
          : FOCUS_MS - cycleOffset,
    cycle: Math.floor(elapsedMs / CYCLE_MS) + 1,
  };
}
export function timerDurations(state: TimerState, now: number) {
  const segments: { start: number; end: number }[] = [];
  let offset = 0;
  for (const run of state.runs) {
    const length = Math.max(0, (run.end ?? now) - run.start);
    if (state.mode === "stopwatch") {
      if (length > 0)
        segments.push({ start: run.start, end: run.start + length });
    } else {
      let cursor = 0;
      while (cursor < length) {
        const phase = (offset + cursor) % CYCLE_MS;
        const work = phase < FOCUS_MS;
        const size = Math.min(
          length - cursor,
          (work ? FOCUS_MS : CYCLE_MS) - phase,
        );
        if (work && size > 0)
          segments.push({
            start: run.start + cursor,
            end: run.start + cursor + size,
          });
        cursor += size;
      }
    }
    offset += length;
  }
  return splitWorkByDate(segments);
}
export function parseTimer(
  raw: string | null,
  now = Date.now(),
): TimerState | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as TimerState;
    if (
      value.version !== 1 ||
      typeof value.id !== "string" ||
      !/^[0-9a-f-]{36}$/i.test(value.id) ||
      !["stopwatch", "pomodoro"].includes(value.mode) ||
      !["running", "paused", "stopped"].includes(value.status) ||
      !Array.isArray(value.runs) ||
      !value.runs.length ||
      value.runs.length > 10_000 ||
      (value.targetMembershipId !== undefined &&
        typeof value.targetMembershipId !== "string")
    )
      return null;
    let previousEnd = 0;
    if (
      value.runs[0].start < now - 731 * 86_400_000 ||
      value.runs[0].start > now + 60_000
    )
      return null;
    for (const [index, run] of value.runs.entries()) {
      if (
        !Number.isFinite(run.start) ||
        run.start > now + 60_000 ||
        run.start < previousEnd ||
        run.start > 8.64e15 ||
        (run.end === undefined
          ? value.status !== "running" || index !== value.runs.length - 1
          : !Number.isFinite(run.end) ||
            run.end < run.start ||
            run.end > now + 60_000)
      )
        return null;
      previousEnd = run.end ?? run.start;
    }
    if (value.status === "running" && value.runs.at(-1)!.end !== undefined)
      return null;
    return value;
  } catch {
    return null;
  }
}
