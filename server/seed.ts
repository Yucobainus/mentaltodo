import type {
  Activity,
  AppData,
  BoardActivity,
  Schedule,
} from "../shared/types.js";
import {
  addDays,
  dateKey,
  dateRange,
  isPlanned,
  toDate,
} from "../shared/stats.js";

export function createSeed(today: string): AppData {
  const date = toDate(today);
  const start = `${today.slice(0, 7)}-01`;
  const end = dateKey(
    new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)),
  );
  const previousStart = dateKey(
    new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - 1, 1)),
  );
  const previousEnd = addDays(start, -1);
  const month = new Intl.DateTimeFormat("ru", {
    month: "long",
    timeZone: "UTC",
  }).format(date);
  const monthTitle = month[0].toUpperCase() + month.slice(1);
  const activities: Activity[] = [
    {
      id: "reading",
      title: "Читать 30 минут",
      description:
        "Небольшое путешествие в новые идеи. Выберите книгу, уберите телефон и подарите себе полчаса спокойного чтения.",
      category: "Развитие",
      icon: "book",
      kind: "simple",
      subtasks: [],
      content:
        "Сейчас читаю: «Атомные привычки», Джеймс Клир.\nПосле чтения записать одну мысль, которую хочется сохранить.",
    },
    {
      id: "morning",
      title: "Утренний ритуал",
      description:
        "Начать день без спешки. Три небольших действия, которые помогают настроиться на свой ритм.",
      category: "Забота о себе",
      icon: "sun",
      kind: "composite",
      subtasks: [
        { id: "water", title: "Стакан воды" },
        { id: "stretch", title: "Лёгкая разминка" },
        { id: "plan", title: "План на день" },
      ],
      content:
        "Не стремиться к идеальному утру. Даже один небольшой шаг уже имеет значение.",
    },
    {
      id: "movement",
      title: "Двигаться с удовольствием",
      description:
        "Прогулка, тренировка или танцы дома — выберите то, что хочется телу сегодня. Хотя бы 30 минут движения.",
      category: "Здоровье",
      icon: "movement",
      kind: "simple",
      subtasks: [],
      content: "Прогулка в парке, йога или велосипед. Главное — регулярность.",
    },
    {
      id: "learning",
      title: "Практиковать TypeScript",
      description:
        "Уделить время своему проекту: разобраться с одной темой и попробовать её на практике.",
      category: "Развитие",
      icon: "code",
      kind: "simple",
      subtasks: [],
      content:
        "Полезные материалы:\nhttps://www.typescriptlang.org/docs/\nhttps://react.dev/learn",
    },
    {
      id: "evening",
      title: "Вечер без экрана",
      description:
        "Отложить устройства за полчаса до сна. Почитать, послушать музыку или просто дать мыслям успокоиться.",
      category: "Забота о себе",
      icon: "moon",
      kind: "simple",
      subtasks: [],
      content: "Поставить телефон на зарядку подальше от кровати.",
    },
    {
      id: "pause",
      title: "Пять минут тишины",
      description:
        "Найти удобное место, закрыть глаза и обратить внимание на дыхание.",
      category: "Забота о себе",
      icon: "leaf",
      kind: "simple",
      subtasks: [],
      content: "Можно начать с одной минуты. Дышать в комфортном темпе.",
    },
  ];
  const daily: Schedule = { type: "daily", days: [], dates: [] };
  const definitions = [
    { activityId: "reading", schedule: daily },
    { activityId: "morning", schedule: daily },
    {
      activityId: "movement",
      schedule: { type: "weekly" as const, days: [1, 3, 5], dates: [] },
    },
    {
      activityId: "learning",
      schedule: { type: "weekly" as const, days: [1, 2, 3, 4, 5], dates: [] },
    },
    { activityId: "evening", schedule: daily },
  ];
  const boards = [
    {
      id: "december",
      title: `${monthTitle} в своём ритме`,
      description: "Маленькие шаги. Заметные перемены.",
      startDate: start,
      endDate: end,
      color: "#31866c",
    },
    {
      id: "energy",
      title: "Здоровье и энергия",
      description: "Больше движения и внимания к себе.",
      startDate: start,
      endDate: end,
      color: "#e3a456",
    },
    {
      id: "previous",
      title: "Прошлый месяц",
      description: "Завершённый цикл. Время посмотреть, что получилось.",
      startDate: previousStart,
      endDate: previousEnd,
      color: "#9396c9",
    },
  ];
  const memberships: BoardActivity[] = [];
  for (const board of boards) {
    const defs =
      board.id === "energy"
        ? definitions.filter((d) =>
            ["morning", "movement"].includes(d.activityId),
          )
        : definitions;
    for (const [index, def] of defs.entries()) {
      const membership: BoardActivity = {
        id: `${board.id}-${def.activityId}`,
        boardId: board.id,
        activityId: def.activityId,
        addedAt: board.startDate,
        schedule: structuredClone(def.schedule),
        progress: {},
      };
      const history = dateRange(
        board.startDate,
        board.endDate < today ? board.endDate : today,
      );
      for (const [dayIndex, day] of history.entries()) {
        if (!isPlanned(board, membership, day)) continue;
        if (day === today) {
          if (def.activityId === "reading")
            membership.progress[day] = { value: 1, completedSubtasks: [] };
          if (def.activityId === "morning")
            membership.progress[day] = {
              value: 1 / 3,
              completedSubtasks: ["water"],
            };
        } else if (
          (dayIndex + index * 2) % 7 !== 3 &&
          (dayIndex + index) % 9 !== 5
        ) {
          membership.progress[day] = {
            value: 1,
            completedSubtasks:
              def.activityId === "morning" ? ["water", "stretch", "plan"] : [],
          };
        }
      }
      memberships.push(membership);
    }
  }
  return { version: 1, activities, boards, memberships };
}
