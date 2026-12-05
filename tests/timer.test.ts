import assert from "node:assert/strict";
import test from "node:test";
import {
  beginTimer,
  pauseTimer,
  resumeTimer,
  stopTimer,
  timerSnapshot,
  timerDurations,
  parseTimer,
  FOCUS_MS,
  BREAK_MS,
} from "../shared/timer.js";
import { splitWorkByDate } from "../shared/time.js";
const start = Date.parse("2026-12-05T09:00:00Z");
const id = "a56b43ef-e8a9-4cca-88a5-99c80bbe432a";

test("stopwatch excludes pauses and freezes after stop, including short sessions", () => {
  let state = beginTimer("stopwatch", start, id);
  state = pauseTimer(state, start + 30_000);
  assert.equal(timerSnapshot(state, start + 600_000).workMs, 30_000);
  state = resumeTimer(state, start + 600_000);
  state = stopTimer(state, start + 615_125);
  assert.equal(timerSnapshot(state, start + 999_999).workMs, 45_125);
  assert.deepEqual(timerDurations(state, start + 999_999), [
    { date: "2026-12-05", durationMs: 45_125 },
  ]);
  const tiny = stopTimer(beginTimer("stopwatch", start, id), start + 250);
  assert.equal(timerDurations(tiny, start + 999)[0].durationMs, 250);
});

test("Pomodoro alternates 25/5 and never credits breaks across multiple cycles", () => {
  const state = beginTimer("pomodoro", start, id);
  assert.equal(timerSnapshot(state, start + FOCUS_MS - 1000).remainingMs, 1000);
  const rest = timerSnapshot(state, start + FOCUS_MS);
  assert.equal(rest.onBreak, true);
  assert.equal(rest.remainingMs, BREAK_MS);
  assert.equal(rest.workMs, FOCUS_MS);
  const next = timerSnapshot(state, start + FOCUS_MS + BREAK_MS);
  assert.equal(next.onBreak, false);
  assert.equal(next.cycle, 2);
  assert.equal(next.remainingMs, FOCUS_MS);
  const stopped = stopTimer(state, start + 2 * (FOCUS_MS + BREAK_MS) + 60_000);
  assert.equal(
    timerSnapshot(stopped, start + 99_000_000).workMs,
    2 * FOCUS_MS + 60_000,
  );
  assert.equal(
    timerDurations(stopped, start).reduce(
      (sum, entry) => sum + entry.durationMs,
      0,
    ),
    2 * FOCUS_MS + 60_000,
  );
});

test("pausing during a Pomodoro break resumes the same phase without crediting idle time", () => {
  let state = pauseTimer(
    beginTimer("pomodoro", start, id),
    start + FOCUS_MS + 120_000,
  );
  assert.equal(timerSnapshot(state, start + 8_000_000).remainingMs, 180_000);
  state = resumeTimer(state, start + 8_000_000);
  state = stopTimer(state, start + 8_000_000 + 180_000 + 60_000);
  assert.equal(timerSnapshot(state, start).workMs, FOCUS_MS + 60_000);
  assert.equal(
    timerDurations(state, start).reduce(
      (sum, entry) => sum + entry.durationMs,
      0,
    ),
    FOCUS_MS + 60_000,
  );
});

test("work is split at Moscow midnight and paused intervals do not shift dates", () => {
  const midnightStart = Date.parse("2026-12-31T20:50:00Z");
  const state = stopTimer(
    beginTimer("pomodoro", midnightStart, id),
    midnightStart + 40 * 60_000,
  );
  assert.deepEqual(timerDurations(state, midnightStart), [
    { date: "2026-12-31", durationMs: 10 * 60_000 },
    { date: "2027-01-01", durationMs: 25 * 60_000 },
  ]);
  assert.deepEqual(
    splitWorkByDate([
      { start: midnightStart, end: midnightStart + 20 * 60_000 },
    ]),
    [
      { date: "2026-12-31", durationMs: 10 * 60_000 },
      { date: "2027-01-01", durationMs: 10 * 60_000 },
    ],
  );
});

test("persisted running, paused and stopped timers restore without interval drift", () => {
  const running = beginTimer("pomodoro", start, id, "member");
  const restored = parseTimer(JSON.stringify(running), start + 70 * 60_000)!;
  assert.equal(restored.targetMembershipId, "member");
  assert.equal(
    timerSnapshot(restored, start + 70 * 60_000).workMs,
    60 * 60_000,
  );
  const paused = pauseTimer(restored, start + 70 * 60_000);
  assert.equal(
    parseTimer(JSON.stringify(paused), start + 80 * 60_000)?.status,
    "paused",
  );
  const stopped = stopTimer(paused, start + 90 * 60_000);
  assert.deepEqual(
    timerDurations(
      parseTimer(JSON.stringify(stopped), start + 100 * 60_000)!,
      start,
    ),
    timerDurations(stopped, start),
  );
  for (const raw of [
    "invalid",
    "{}",
    JSON.stringify({ ...running, runs: [{ start, end: start - 1 }] }),
    JSON.stringify({
      ...paused,
      runs: [{ start, end: start + 999_999_999_999 }],
    }),
    JSON.stringify({ ...paused, runs: [{ start }, { start }] }),
  ])
    assert.equal(parseTimer(raw, start + 1000), null);
});
