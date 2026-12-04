import express, { type ErrorRequestHandler } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { AppData } from "../shared/types.js";
import { isPlanned, todayKey, toDate } from "../shared/stats.js";
import type { JsonStore } from "./store.js";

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
const activitySchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    description: z.string().trim().max(2000).default(""),
    category: z.enum(["Здоровье", "Развитие", "Забота о себе", "Личное"]),
    icon: z.enum(["book", "movement", "sun", "moon", "leaf", "code"]),
    kind: z.enum(["simple", "composite"]),
    subtasks: z
      .array(z.object({ title: z.string().trim().min(1).max(120) }))
      .max(20)
      .default([]),
    content: z.string().max(5000).default(""),
  })
  .refine(
    (value) => value.kind === "simple" || value.subtasks.length > 0,
    "Добавьте хотя бы один шаг",
  );

export function createApp(store: JsonStore, clock: () => string = todayKey) {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "100kb" }));
  // This prototype is bound to loopback. Reject cross-origin writes to local data.
  app.use("/api", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    const origin = req.get("origin");
    if (origin && !["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      try {
        if (
          !["localhost", "127.0.0.1", "[::1]"].includes(
            new URL(origin).hostname,
          )
        )
          throw new Error();
      } catch {
        return next(new HttpError(403, "Источник запроса не разрешён"));
      }
    }
    next();
  });
  const snapshot = (data: AppData) => ({ data, today: clock() });
  app.get("/api/health", (_req, res) => res.json({ ok: true }));
  app.get("/api/bootstrap", (_req, res) => res.json(snapshot(store.read())));
  app.post("/api/boards", async (req, res) => {
    const input = boardSchema.parse(req.body);
    const data = await store.update((draft) => {
      draft.boards.push({ id: randomUUID(), ...input });
    });
    res.status(201).json(snapshot(data));
  });
  app.patch("/api/boards/:id", async (req, res) => {
    const input = boardSchema.parse(req.body);
    const data = await store.update((draft) => {
      const board = draft.boards.find((b) => b.id === req.params.id);
      if (!board) throw new HttpError(404, "Доска не найдена");
      Object.assign(board, input);
    });
    res.json(snapshot(data));
  });
  app.post("/api/activities", async (req, res) => {
    const input = activitySchema.parse(req.body);
    const data = await store.update((draft) => {
      draft.activities.push({
        ...input,
        id: randomUUID(),
        subtasks:
          input.kind === "composite"
            ? input.subtasks.map((s) => ({ ...s, id: randomUUID() }))
            : [],
      });
    });
    res.status(201).json(snapshot(data));
  });
  app.patch("/api/activities/:id/notes", async (req, res) => {
    const input = z.object({ content: z.string().max(5000) }).parse(req.body);
    const data = await store.update((draft) => {
      const activity = draft.activities.find((a) => a.id === req.params.id);
      if (!activity) throw new HttpError(404, "Активность не найдена");
      activity.content = input.content;
    });
    res.json(snapshot(data));
  });
  app.post("/api/boards/:id/activities", async (req, res) => {
    const input = z
      .object({
        activityId: z.string(),
        schedule: scheduleSchema,
        addedAt: dateSchema,
      })
      .parse(req.body);
    const data = await store.update((draft) => {
      const board = draft.boards.find((b) => b.id === req.params.id);
      if (!board) throw new HttpError(404, "Доска не найдена");
      if (!draft.activities.some((a) => a.id === input.activityId))
        throw new HttpError(404, "Активность не найдена");
      if (
        draft.memberships.some(
          (m) => m.boardId === board.id && m.activityId === input.activityId,
        )
      )
        throw new HttpError(409, "Активность уже есть на этой доске");
      if (input.addedAt < board.startDate || input.addedAt > board.endDate)
        throw new HttpError(400, "Дата добавления должна быть в периоде доски");
      draft.memberships.push({
        ...input,
        id: randomUUID(),
        boardId: board.id,
        progress: {},
      });
    });
    res.status(201).json(snapshot(data));
  });
  app.put("/api/memberships/:id/progress", async (req, res) => {
    const input = z
      .object({
        date: dateSchema,
        done: z.boolean().optional(),
        completedSubtasks: z.array(z.string()).max(20).optional(),
      })
      .refine(
        (v) => (v.done !== undefined) !== (v.completedSubtasks !== undefined),
        "Укажите один способ выполнения",
      )
      .parse(req.body);
    const data = await store.update((draft) => {
      const membership = draft.memberships.find((m) => m.id === req.params.id);
      if (!membership)
        throw new HttpError(404, "Активность на доске не найдена");
      const board = draft.boards.find((b) => b.id === membership.boardId)!;
      const activity = draft.activities.find(
        (a) => a.id === membership.activityId,
      )!;
      if (input.date > clock())
        throw new HttpError(400, "Будущие дни пока нельзя отметить");
      if (!isPlanned(board, membership, input.date))
        throw new HttpError(400, "На эту дату активность не запланирована");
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
      if (value === 0) delete membership.progress[input.date];
      else membership.progress[input.date] = { value, completedSubtasks };
    });
    res.json(snapshot(data));
  });
  app.use("/api", (_req, _res, next) =>
    next(new HttpError(404, "Метод API не найден")),
  );
  const handleError: ErrorRequestHandler = (error, _req, res, _next) => {
    if (error instanceof z.ZodError) {
      res
        .status(400)
        .json({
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
