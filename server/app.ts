import express, { type ErrorRequestHandler, type Response } from "express";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type {
  AppData,
  Board,
  BoardActivity,
  Activity,
} from "../shared/types.js";
import {
  canEditProgress,
  baseProgressAt,
  performanceAt,
  matchesSchedule,
  inActivityPeriod,
  isPlanned,
  todayKey,
  toDate,
} from "../shared/stats.js";
import type { DataStore } from "./store.js";
import type { AuthAccess } from "./auth.js";
import { MAX_COUNT } from "../shared/quantity.js";
import {
  activityNodes,
  hasProgress,
  membershipNodes,
  placements,
  structureChanged,
} from "../shared/tree.js";
import {
  childSchema,
  normalizeChildren,
  validateTreeSize,
  syncChildren,
  childTargetsSchema,
  applyChildTargets,
  InvalidActivityTree,
} from "./activity-tree.js";

class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(
    (value) =>
      !Number.isNaN(toDate(value).getTime()) &&
      toDate(value).toISOString().slice(0, 10) === value,
    "Некорректная дата",
  );
const scheduleSchema = z
  .object({
    type: z.enum(["daily", "weekly", "monthly", "custom"]),
    days: z.array(z.number().int().min(0).max(31)).max(31),
    dates: z.array(dateSchema).max(730),
  })
  .superRefine((value, context) => {
    if (
      value.type === "weekly" &&
      (!value.days.length || value.days.some((day) => day > 6))
    )
      context.addIssue({ code: "custom", message: "Выберите дни недели" });
    if (
      value.type === "monthly" &&
      (!value.days.length || value.days.some((day) => day < 1))
    )
      context.addIssue({ code: "custom", message: "Выберите числа месяца" });
    if (value.type === "custom" && !value.dates.length)
      context.addIssue({ code: "custom", message: "Выберите даты" });
  });
const boardSchema = z
  .object({
    title: z.string().trim().min(1).max(100),
    description: z.string().trim().max(500).default(""),
    startDate: dateSchema,
    endDate: dateSchema,
    color: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/)
      .default("#31866c"),
  })
  .refine(
    (value) =>
      value.endDate >= value.startDate &&
      (toDate(value.endDate).getTime() - toDate(value.startDate).getTime()) /
        86400000 <=
        730,
    "Период доски — от 1 до 731 дня",
  );
const activityFields = z.object({
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2000).default(""),
  category: z.enum(["Здоровье", "Развитие", "Забота о себе", "Личное"]),
  icon: z.enum(["book", "movement", "sun", "moon", "leaf", "code"]),
  kind: z.enum(["simple", "composite", "timed", "quantity", "group"]),
  children: z.array(childSchema(1)).max(20).optional(),
  targetSeconds: z.number().int().min(1).max(86400).optional(),
  targetCount: z.number().int().min(1).max(MAX_COUNT).optional(),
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
});
const validActivity = (value: {
  kind: string;
  subtasks: unknown[];
  targetSeconds?: number;
  targetCount?: number;
  children?: unknown[];
}) =>
  value.kind === "group"
    ? !!value.children?.length
    : value.kind === "composite"
      ? value.subtasks.length > 0
      : value.kind === "quantity"
        ? !!value.targetCount
        : value.kind !== "timed" || !!value.targetSeconds;
const activitySchema = activityFields.refine(
  validActivity,
  "Добавьте шаги составной активности или укажите цель по времени / количеству",
);
const editActivitySchema = activityFields
  .extend({ confirmProgressChange: z.boolean().default(false) })
  .refine(
    validActivity,
    "Добавьте шаги составной активности или укажите цель по времени / количеству",
  );
const completionModeSchema = z.enum(["repeating", "once"]);
function initializeOnceProgress(
  board: Board,
  membership: BoardActivity,
  activity: Activity,
  today: string,
) {
  if (membership.onceProgress !== undefined) return;
  membership.onceProgress = {};
  const completed = new Set<string>();
  let done = false;
  let previousValue = 0;
  for (const date of Object.keys(membership.progress).sort()) {
    if (
      date > today ||
      !inActivityPeriod(board, membership, date) ||
      !isPlanned(board, { ...membership, mode: "repeating" }, date)
    )
      continue;
    const entry = membership.progress[date];
    if (activity.kind === "composite") {
      for (const id of entry.completedSubtasks)
        if (activity.subtasks.some((step) => step.id === id)) completed.add(id);
    } else done ||= entry.value >= 1;
    const value =
      activity.kind === "composite"
        ? completed.size / activity.subtasks.length
        : done
          ? 1
          : 0;
    if (value !== previousValue)
      membership.onceProgress[date] = {
        value,
        completedSubtasks: [...completed],
      };
    previousValue = value;
  }
}

export function createApp(
  storeForUser: (ownerId: string) => DataStore,
  auth: AuthAccess,
  options: { allowedOrigins: string[]; production?: boolean },
  clock: () => string = todayKey,
) {
  const app = express();
  const store = (res: Response) => res.locals.store as DataStore;
  app.disable("x-powered-by");
  if (options.production) app.set("trust proxy", 1);
  app.use(
    helmet({
      contentSecurityPolicy: options.production
        ? {
            directives: {
              styleSrc: [
                "'self'",
                "'unsafe-inline'",
                "https://fonts.googleapis.com",
              ],
              fontSrc: ["'self'", "https://fonts.gstatic.com"],
              imgSrc: ["'self'", "data:"],
              connectSrc: ["'self'"],
            },
          }
        : false,
    }),
  );
  app.use("/api", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    const origin = req.get("origin");
    if (origin && !["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      try {
        if (!options.allowedOrigins.includes(new URL(origin).origin))
          throw new Error();
      } catch {
        return next(new HttpError(403, "Источник запроса не разрешён"));
      }
    }
    next();
  });
  app.use(
    "/api/auth",
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 40,
      skipSuccessfulRequests: true,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      message: { error: "Слишком много попыток. Попробуйте позже." },
    }),
  );
  app.use("/api/auth", (req, _res, next) => {
    // Overwrite any user-supplied value using Express's trusted proxy resolution.
    req.headers["x-mental-client-ip"] =
      req.ip ?? req.socket.remoteAddress ?? "";
    next();
  });
  app.all("/api/auth/{*path}", auth.handler);
  app.use(express.json({ limit: "2mb" }));
  const snapshot = (data: AppData) => ({ data, today: clock() });
  app.get("/api/health", (_req, res) => res.json({ ok: true }));
  app.use("/api", async (req, res, next) => {
    const user = await auth.getUser(req.headers);
    if (!user) {
      res
        .status(401)
        .json({ error: "Войдите в аккаунт, чтобы открыть своё пространство." });
      return;
    }
    res.locals.user = user;
    res.locals.store = storeForUser(user.id);
    next();
  });
  app.get("/api/bootstrap", async (_req, res) =>
    res.json(snapshot(await store(res).read())),
  );
  app.post("/api/boards", async (req, res) => {
    const input = boardSchema.parse(req.body);
    const data = await store(res).update((draft) => {
      draft.boards.push({ id: randomUUID(), ...input });
    });
    res.status(201).json(snapshot(data));
  });
  app.patch("/api/boards/:id", async (req, res) => {
    const input = boardSchema.parse(req.body);
    const data = await store(res).update((draft) => {
      const board = draft.boards.find((b) => b.id === req.params.id);
      if (!board) throw new HttpError(404, "Доска не найдена");
      Object.assign(board, input);
    });
    res.json(snapshot(data));
  });
  app.delete("/api/boards/:id", async (req, res) => {
    const data = await store(res).update((draft) => {
      if (!draft.boards.some((board) => board.id === req.params.id))
        throw new HttpError(404, "Доска не найдена");
      draft.boards = draft.boards.filter((board) => board.id !== req.params.id);
      draft.memberships = draft.memberships.filter(
        (m) => m.boardId !== req.params.id,
      );
    });
    res.json(snapshot(data));
  });
  app.delete("/api/activities/:id", async (req, res) => {
    const data = await store(res).update((draft) => {
      if (!draft.activities.some((activity) => activity.id === req.params.id))
        throw new HttpError(404, "Активность не найдена");
      draft.activities = draft.activities.filter(
        (activity) => activity.id !== req.params.id,
      );
      draft.memberships = draft.memberships.filter(
        (m) => m.activityId !== req.params.id,
      );
    });
    res.json(snapshot(data));
  });
  app.delete("/api/memberships/:id", async (req, res) => {
    const data = await store(res).update((draft) => {
      if (!draft.memberships.some((m) => m.id === req.params.id))
        throw new HttpError(404, "Активность на доске не найдена");
      draft.memberships = draft.memberships.filter(
        (m) => m.id !== req.params.id,
      );
    });
    res.json(snapshot(data));
  });
  app.post("/api/activities", async (req, res) => {
    const input = activitySchema.parse(req.body);
    const data = await store(res).update((draft) => {
      const activity: Activity = {
        ...input,
        id: randomUUID(),
        subtasks:
          input.kind === "composite"
            ? input.subtasks.map((s) => ({ ...s, id: randomUUID() }))
            : [],
        ...(input.kind === "group"
          ? { children: normalizeChildren(input.children) }
          : { children: undefined }),
      };
      if (activity.children === undefined) delete activity.children;
      validateTreeSize(activity);
      draft.activities.push(activity);
    });
    res.status(201).json(snapshot(data));
  });
  app.patch("/api/activities/:id/notes", async (req, res) => {
    const input = z.object({ content: z.string().max(5000) }).parse(req.body);
    const data = await store(res).update((draft) => {
      const activity = draft.activities.find((a) => a.id === req.params.id);
      if (!activity) throw new HttpError(404, "Активность не найдена");
      activity.content = input.content;
    });
    res.json(snapshot(data));
  });
  app.patch("/api/activities/:id", async (req, res) => {
    const { confirmProgressChange, ...input } = editActivitySchema.parse(
      req.body,
    );
    const data = await store(res).update((draft) => {
      const activity = draft.activities.find((a) => a.id === req.params.id);
      if (!activity) throw new HttpError(404, "Активность не найдена");
      const seen = new Set<string>();
      const subtasks =
        input.kind !== "composite"
          ? []
          : input.subtasks.map((step) => {
              if (
                step.id !== undefined &&
                (!activity.subtasks.some((s) => s.id === step.id) ||
                  seen.has(step.id))
              )
                throw new HttpError(
                  400,
                  "Неизвестный или повторяющийся шаг активности",
                );
              const id = step.id ?? randomUUID();
              seen.add(id);
              return { id, title: step.title };
            });
      const nextActivity: Activity = {
        ...activity,
        ...input,
        subtasks,
        children:
          input.kind === "group"
            ? normalizeChildren(input.children, activity.children)
            : activity.children,
      };
      if (nextActivity.children === undefined) delete nextActivity.children;
      validateTreeSize(nextActivity);
      const structuralChange = structureChanged(activity, nextActivity);
      const memberships = draft.memberships.filter(
        (m) => m.activityId === activity.id,
      );
      if (
        structuralChange &&
        memberships.some(hasProgress) &&
        !confirmProgressChange
      )
        throw new HttpError(
          409,
          "Изменение типа, шагов или подактивностей пересчитает прогресс на всех досках. Подтвердите изменение в редакторе.",
        );
      if (
        structuralChange &&
        (input.kind === "simple" || input.kind === "composite")
      ) {
        for (const membership of memberships) {
          for (const [history, keepZero] of [
            [membership.progress, false],
            [membership.onceProgress ?? {}, true],
          ] as const) {
            for (const [date, entry] of Object.entries(history)) {
              const completedSubtasks =
                input.kind === "simple"
                  ? []
                  : activity.kind === "simple"
                    ? entry.value >= 1
                      ? subtasks.map((step) => step.id)
                      : []
                    : entry.completedSubtasks.filter((id) => seen.has(id));
              const value =
                input.kind === "simple"
                  ? entry.value >= 1
                    ? 1
                    : 0
                  : completedSubtasks.length / subtasks.length;
              if (value === 0 && !keepZero) delete history[date];
              else history[date] = { value, completedSubtasks };
            }
          }
        }
      }
      for (const membership of memberships) {
        if (input.kind === "timed") {
          membership.tracking = "time";
          membership.targetSeconds ??= input.targetSeconds!;
        } else if (input.kind === "quantity") {
          membership.tracking = "quantity";
          membership.targetCount ??= input.targetCount!;
        } else if (input.kind === "group") {
          membership.tracking = "group";
          syncChildren(membership, nextActivity, activity);
        } else delete membership.tracking;
      }
      Object.assign(activity, nextActivity);
    });
    res.json(snapshot(data));
  });
  app.post("/api/boards/:id/activities", async (req, res) => {
    const input = z
      .object({
        activityId: z.string(),
        schedule: scheduleSchema,
        addedAt: dateSchema,
        mode: completionModeSchema.default("repeating"),
        targetSeconds: z.number().int().min(1).max(86400).optional(),
        targetCount: z.number().int().min(1).max(MAX_COUNT).optional(),
        childTargets: childTargetsSchema,
      })
      .parse(req.body);
    const data = await store(res).update((draft) => {
      const board = draft.boards.find((b) => b.id === req.params.id);
      if (!board) throw new HttpError(404, "Доска не найдена");
      const activity = draft.activities.find((a) => a.id === input.activityId);
      if (!activity) throw new HttpError(404, "Активность не найдена");
      if (activity.kind !== "timed" && input.targetSeconds !== undefined)
        throw new HttpError(
          400,
          "Цель по времени доступна только для активности с учётом времени",
        );
      if (activity.kind !== "quantity" && input.targetCount !== undefined)
        throw new HttpError(
          400,
          "Цель по количеству доступна только для количественной активности",
        );
      if (
        draft.memberships.some(
          (m) => m.boardId === board.id && m.activityId === input.activityId,
        )
      )
        throw new HttpError(409, "Активность уже есть на этой доске");
      if (input.addedAt < board.startDate || input.addedAt > board.endDate)
        throw new HttpError(400, "Дата добавления должна быть в периоде доски");
      const { childTargets, ...fields } = input;
      const membership: BoardActivity = {
        ...fields,
        id: randomUUID(),
        boardId: board.id,
        progress: {},
        ...(input.mode === "once" ? { onceProgress: {} } : {}),
        ...(activity.kind === "timed"
          ? {
              tracking: "time" as const,
              targetSeconds: input.targetSeconds ?? activity.targetSeconds!,
              timeSessions: [],
            }
          : {}),
        ...(activity.kind === "quantity"
          ? {
              tracking: "quantity" as const,
              targetCount: input.targetCount ?? activity.targetCount!,
              counts: {},
            }
          : {}),
        ...(activity.kind === "group" ? { tracking: "group" as const } : {}),
      };
      syncChildren(membership, activity);
      applyChildTargets(membership, activity, childTargets);
      draft.memberships.push(membership);
    });
    res.status(201).json(snapshot(data));
  });
  app.patch("/api/memberships/:id", async (req, res) => {
    const input = z
      .object({
        schedule: scheduleSchema,
        addedAt: dateSchema,
        mode: completionModeSchema.optional(),
        confirmModeChange: z.boolean().default(false),
        childTargets: childTargetsSchema,
        targetSeconds: z.number().int().min(1).max(86400).optional(),
        targetCount: z.number().int().min(1).max(MAX_COUNT).optional(),
      })
      .parse(req.body);
    const data = await store(res).update((draft) => {
      const membership = draft.memberships.find((m) => m.id === req.params.id);
      if (!membership)
        throw new HttpError(404, "Активность на доске не найдена");
      const board = draft.boards.find((b) => b.id === membership.boardId)!;
      const activity = draft.activities.find(
        (a) => a.id === membership.activityId,
      )!;
      if (input.targetSeconds !== undefined && activity.kind !== "timed")
        throw new HttpError(
          400,
          "Цель по времени доступна только для активности с учётом времени",
        );
      if (activity.kind !== "quantity" && input.targetCount !== undefined)
        throw new HttpError(
          400,
          "Цель по количеству доступна только для количественной активности",
        );
      if (input.addedAt < board.startDate || input.addedAt > board.endDate)
        throw new HttpError(400, "Дата добавления должна быть в периоде доски");
      const mode = input.mode ?? membership.mode ?? "repeating";
      if (
        mode !== (membership.mode ?? "repeating") &&
        hasProgress(membership) &&
        !input.confirmModeChange
      )
        throw new HttpError(
          409,
          "Подтвердите смену режима выполнения в настройках активности.",
        );
      if (
        mode === "once" &&
        activity.kind !== "timed" &&
        activity.kind !== "quantity" &&
        activity.kind !== "group"
      ) {
        const activity = draft.activities.find(
          (a) => a.id === membership.activityId,
        )!;
        membership.addedAt = input.addedAt;
        initializeOnceProgress(board, membership, activity, clock());
      }
      Object.assign(membership, {
        schedule: input.schedule,
        addedAt: input.addedAt,
        mode,
      });
      if (activity.kind === "timed") {
        membership.tracking = "time";
        membership.targetSeconds =
          input.targetSeconds ??
          membership.targetSeconds ??
          activity.targetSeconds!;
      }
      if (activity.kind === "quantity") {
        membership.tracking = "quantity";
        membership.targetCount =
          input.targetCount ?? membership.targetCount ?? activity.targetCount!;
      }
      const definitions = activityNodes(activity);
      for (const child of membershipNodes(membership).slice(1)) {
        child.addedAt = membership.addedAt;
        child.schedule = membership.schedule;
        const definition = definitions.find((a) => a.id === child.activityId);
        if (
          mode === "once" &&
          definition &&
          ["simple", "composite"].includes(definition.kind)
        )
          initializeOnceProgress(board, child, definition, clock());
        child.mode = mode;
      }
      applyChildTargets(membership, activity, input.childTargets);
    });
    res.json(snapshot(data));
  });
  app.post("/api/memberships/:id/time-sessions", async (req, res) => {
    const input = z
      .object({
        id: z.string().uuid(),
        source: z.enum(["stopwatch", "pomodoro"]),
        durations: z
          .array(
            z.object({
              date: dateSchema,
              durationMs: z.number().int().min(1).max(86_400_000),
            }),
          )
          .min(1)
          .max(731),
      })
      .refine(
        (value) =>
          new Set(value.durations.map((entry) => entry.date)).size ===
          value.durations.length,
        "Для каждой даты передавайте одну сумму времени",
      )
      .parse(req.body);
    const durations = [...input.durations].sort((a, b) =>
      a.date.localeCompare(b.date),
    );
    let created = true;
    const data = await store(res).update((draft) => {
      for (const owner of draft.memberships.flatMap(membershipNodes)) {
        const existing = owner.timeSessions?.find(
          (session) => session.id === input.id,
        );
        if (!existing) continue;
        if (
          owner.id !== req.params.id ||
          existing.source !== input.source ||
          JSON.stringify(existing.durations) !== JSON.stringify(durations)
        )
          throw new HttpError(
            409,
            "Эта сессия уже зачтена с другими параметрами. Проверьте выбранную активность.",
          );
        created = false;
        return;
      }
      const placement = placements(draft).find(
        (p) => p.membership.id === req.params.id,
      );
      if (!placement)
        throw new HttpError(404, "Активность на доске не найдена");
      const { membership, activity } = placement;
      const board = draft.boards.find((b) => b.id === membership.boardId)!;
      if (activity.kind !== "timed" || membership.tracking !== "time")
        throw new HttpError(400, "Выберите активность с учётом времени");
      for (const entry of durations) {
        if (entry.date > clock())
          throw new HttpError(400, "Нельзя зачесть время будущего дня");
        if (!inActivityPeriod(board, membership, entry.date))
          throw new HttpError(
            400,
            "Время сессии должно попадать в период активности на доске",
          );
      }
      membership.timeSessions ??= [];
      membership.timeSessions.push({
        id: input.id,
        source: input.source,
        durations,
      });
    });
    res.status(created ? 201 : 200).json(snapshot(data));
  });
  app.put(
    "/api/memberships/:id/repetitions/:repetitionId",
    async (req, res) => {
      const repetitionId = z.string().uuid().parse(req.params.repetitionId);
      const input = z
        .object({ date: dateSchema, done: z.boolean() })
        .parse(req.body);
      let created = false;
      const data = await store(res).update((draft) => {
        const placement = placements(draft).find(
          (p) => p.membership.id === req.params.id,
        );
        if (!placement)
          throw new HttpError(404, "Активность на доске не найдена");
        const { membership, activity } = placement;
        if (activity.kind !== "simple" && activity.kind !== "composite")
          throw new HttpError(
            400,
            "Для времени и количества укажите больший результат; группа считается по подактивностям",
          );
        const existingOwner = draft.memberships
          .flatMap(membershipNodes)
          .find((m) =>
            m.repetitions?.some((entry) => entry.id === repetitionId),
          );
        const existing = existingOwner?.repetitions?.find(
          (entry) => entry.id === repetitionId,
        );
        if (
          existing &&
          (existingOwner!.id !== membership.id || existing.date !== input.date)
        )
          throw new HttpError(
            409,
            "Это повторное выполнение уже сохранено с другими параметрами",
          );
        if (existing && existing.active === input.done) return;
        const board = draft.boards.find((b) => b.id === membership.boardId)!;
        if (!input.done) {
          if (!existing)
            throw new HttpError(404, "Повторное выполнение не найдено");
          existing.active = false;
          return;
        }
        if (existing)
          throw new HttpError(
            409,
            "Повторное выполнение уже отменено. Создайте новое",
          );
        if (
          input.date > clock() ||
          !inActivityPeriod(board, membership, input.date) ||
          (membership.mode !== "once" &&
            !matchesSchedule(input.date, membership.schedule))
        )
          throw new HttpError(
            400,
            "Выберите прошедший или сегодняшний запланированный день",
          );
        if (performanceAt(board, membership, input.date).clean < 1)
          throw new HttpError(
            409,
            "Сначала завершите основное выполнение активности",
          );
        membership.repetitions ??= [];
        membership.repetitions.push({
          id: repetitionId,
          date: input.date,
          mode: membership.mode ?? "repeating",
          active: true,
        });
        created = true;
      });
      res.status(created ? 201 : 200).json(snapshot(data));
    },
  );
  app.put("/api/memberships/:id/progress", async (req, res) => {
    const input = z
      .object({
        date: dateSchema,
        done: z.boolean().optional(),
        completedSubtasks: z.array(z.string()).max(20).optional(),
        quantity: z.number().int().min(0).max(MAX_COUNT).optional(),
      })
      .refine(
        (v) =>
          [v.done, v.completedSubtasks, v.quantity].filter(
            (x) => x !== undefined,
          ).length === 1,
        "Укажите один способ выполнения",
      )
      .parse(req.body);
    const data = await store(res).update((draft) => {
      const placement = placements(draft).find(
        (p) => p.membership.id === req.params.id,
      );
      if (!placement)
        throw new HttpError(404, "Активность на доске не найдена");
      const { membership, activity } = placement;
      const board = draft.boards.find((b) => b.id === membership.boardId)!;
      if (activity.kind === "group")
        throw new HttpError(
          400,
          "Прогресс группы складывается из подактивностей",
        );
      if (activity.kind === "timed")
        throw new HttpError(
          400,
          "Для этой активности сохраняйте сессии времени",
        );
      if (input.date > clock())
        throw new HttpError(400, "Будущие дни пока нельзя отметить");
      if (
        !inActivityPeriod(board, membership, input.date) ||
        (membership.mode !== "once" &&
          !isPlanned(board, membership, input.date))
      )
        throw new HttpError(400, "На эту дату активность не запланирована");
      if (!canEditProgress(board, membership, input.date))
        throw new HttpError(
          409,
          "У чек-листа есть более поздние отметки. Измените его в последнюю дату отметки или позже.",
        );
      if (activity.kind === "quantity") {
        if (input.quantity === undefined)
          throw new HttpError(400, "Укажите выполненное количество");
        membership.counts ??= {};
        if (input.quantity === 0) delete membership.counts[input.date];
        else membership.counts[input.date] = input.quantity;
        return;
      }
      if (input.quantity !== undefined)
        throw new HttpError(
          400,
          "Количество доступно только для количественной активности",
        );
      let completedSubtasks: string[] = [];
      let value = input.done ? 1 : 0;
      if (activity.kind === "composite") {
        completedSubtasks =
          input.completedSubtasks !== undefined
            ? [...new Set(input.completedSubtasks)]
            : input.done
              ? activity.subtasks.map((s) => s.id)
              : [];
        if (
          completedSubtasks.some(
            (id) => !activity.subtasks.some((s) => s.id === id),
          )
        )
          throw new HttpError(400, "Неизвестный шаг активности");
        value = completedSubtasks.length / activity.subtasks.length;
      } else if (input.completedSubtasks !== undefined)
        throw new HttpError(400, "У простой активности нет отдельных шагов");
      if (membership.mode === "once") {
        const previous = baseProgressAt(board, membership, input.date);
        if (
          (previous?.value ?? 0) === value &&
          (previous?.completedSubtasks.length ?? 0) ===
            completedSubtasks.length &&
          completedSubtasks.every((id) =>
            previous?.completedSubtasks.includes(id),
          )
        )
          return;
        membership.onceProgress ??= {};
        membership.onceProgress[input.date] = { value, completedSubtasks };
      } else if (value === 0) delete membership.progress[input.date];
      else membership.progress[input.date] = { value, completedSubtasks };
    });
    res.json(snapshot(data));
  });
  app.use("/api", (_req, _res, next) =>
    next(new HttpError(404, "Метод API не найден")),
  );
  const handleError: ErrorRequestHandler = (error, _req, res, _next) => {
    if (error?.type === "entity.too.large") {
      res.status(413).json({
        error:
          "Слишком большой объём данных. Сократите описания и заметки подактивностей.",
      });
      return;
    }
    if (error instanceof InvalidActivityTree) {
      res.status(400).json({ error: error.message });
      return;
    }
    if (error instanceof z.ZodError) {
      res.status(400).json({
        error: error.issues[0]?.message ?? "Проверьте введённые данные",
      });
      return;
    }
    if (error instanceof HttpError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    if (error instanceof SyntaxError && "body" in error) {
      res.status(400).json({ error: "Некорректный JSON" });
      return;
    }
    console.error(error);
    res
      .status(500)
      .json({ error: "Не удалось сохранить данные. Попробуйте ещё раз." });
  };
  app.use(handleError);
  return app;
}
