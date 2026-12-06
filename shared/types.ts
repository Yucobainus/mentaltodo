export type DateKey = string;
export type Category = "Здоровье" | "Развитие" | "Забота о себе" | "Личное";
export type ActivityIcon =
  | "book"
  | "movement"
  | "sun"
  | "moon"
  | "leaf"
  | "code";
export interface Activity {
  id: string;
  title: string;
  description: string;
  category: Category;
  icon: ActivityIcon;
  kind: "simple" | "composite" | "timed" | "quantity" | "group";
  targetSeconds?: number;
  targetCount?: number;
  subtasks: { id: string; title: string }[];
  content: string;
  children?: Activity[];
}
export interface Board {
  id: string;
  title: string;
  description: string;
  startDate: DateKey;
  endDate: DateKey;
  color: string;
}
export interface Schedule {
  type: "daily" | "weekly" | "monthly" | "custom";
  days: number[];
  dates: DateKey[];
}
export interface ProgressEntry {
  value: number;
  completedSubtasks: string[];
}
export type CompletionMode = "repeating" | "once";
export interface TimeDuration {
  date: DateKey;
  durationMs: number;
}
export interface TimeSession {
  id: string;
  source: "stopwatch" | "pomodoro";
  durations: TimeDuration[];
}
export interface Repetition {
  id: string;
  date: DateKey;
  mode: CompletionMode;
  active: boolean;
}
export interface BoardActivity {
  id: string;
  boardId: string;
  activityId: string;
  addedAt: DateKey;
  schedule: Schedule;
  mode?: CompletionMode;
  progress: Record<DateKey, ProgressEntry>;
  onceProgress?: Record<DateKey, ProgressEntry>;
  tracking?: "time" | "quantity" | "group";
  targetSeconds?: number;
  timeSessions?: TimeSession[];
  targetCount?: number;
  counts?: Record<DateKey, number>;
  children?: BoardActivity[];
  repetitions?: Repetition[];
}
export interface AppData {
  version: 1;
  activities: Activity[];
  boards: Board[];
  memberships: BoardActivity[];
}
export interface Bootstrap {
  data: AppData;
  today: DateKey;
}
export interface AuthUser {
  id: string;
  name: string;
  email: string;
}
export interface ActivityStats {
  planned: number;
  completed: number;
  percent: number;
  overdonePercent: number;
  totalPercent: number;
  overdoneCompleted: number;
  totalCompleted: number;
  expectedPercent: number;
  bestStreak: number;
  currentStreak: number;
  missed: number;
  trackedMs?: number;
  targetMs?: number;
  counted?: number;
  targetCount?: number;
}
