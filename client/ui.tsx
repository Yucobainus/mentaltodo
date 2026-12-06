import {
  createContext,
  useContext,
  useEffect,
  useRef,
  type ReactNode,
} from "react";
import { BookOpen, Dumbbell, Sun, Moon, Leaf, Code2, X } from "lucide-react";
import type { ActivityIcon, Schedule } from "../shared/types";
import { toDate } from "../shared/stats";

const icons = {
  book: BookOpen,
  movement: Dumbbell,
  sun: Sun,
  moon: Moon,
  leaf: Leaf,
  code: Code2,
};
export const FormErrorContext = createContext("");
export function ActivityGlyph({
  icon,
  className = "",
}: {
  icon: ActivityIcon;
  className?: string;
}) {
  const Icon = icons[icon];
  return (
    <span className={`activity-glyph ${icon} ${className}`}>
      <Icon size={21} strokeWidth={1.7} />
    </span>
  );
}
export const percent = (value: number) =>
  value > 0 && value < 0.05 ? "<0,1%" : `${number(value)}%`;
export const number = (value: number) =>
  new Intl.NumberFormat("ru", { maximumFractionDigits: 1 }).format(value);
export const formatDate = (
  date: string,
  options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" },
) =>
  new Intl.DateTimeFormat("ru", { ...options, timeZone: "UTC" }).format(
    toDate(date),
  );
export const weekdays = [
  { value: 1, title: "Пн" },
  { value: 2, title: "Вт" },
  { value: 3, title: "Ср" },
  { value: 4, title: "Чт" },
  { value: 5, title: "Пт" },
  { value: 6, title: "Сб" },
  { value: 0, title: "Вс" },
];
export function scheduleLabel(schedule: Schedule) {
  if (schedule.type === "daily") return "Каждый день";
  if (schedule.type === "weekly")
    return weekdays
      .filter((day) => schedule.days.includes(day.value))
      .map((day) => day.title)
      .join(", ");
  if (schedule.type === "monthly")
    return `${[...schedule.days].sort((a, b) => a - b).join(", ")} числа`;
  return `${schedule.dates.length} выбранных дат`;
}
export function ProgressBar({
  value,
  expected,
  label = "Прогресс",
  className = "",
}: {
  value: number;
  expected?: number;
  label?: string;
  className?: string;
}) {
  return (
    <div
      className={`progress-track ${className}`}
      role="progressbar"
      aria-label={label}
      aria-valuenow={Math.round(Math.min(100, Math.max(0, value)))}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <span
        className="progress-fill"
        style={{ width: `${Math.min(100, Math.max(0, value))}%` }}
      />
      {expected !== undefined && expected > 0 && expected < 100 && (
        <span
          className="progress-marker"
          title={`По плану к этой дате: ${percent(expected)}`}
          style={{ left: `${expected}%` }}
        />
      )}
    </div>
  );
}
export function Modal({
  title,
  children,
  onClose,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const error = useContext(FormErrorContext);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={`modal ${wide ? "wide" : ""}`}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      aria-labelledby="modal-title"
    >
      <header className="modal-header">
        <h2 id="modal-title">{title}</h2>
        <button
          className="icon-button"
          onClick={onClose}
          aria-label="Закрыть окно"
        >
          <X size={21} />
        </button>
      </header>
      {error && (
        <div className="modal-error" role="alert">
          {error}
        </div>
      )}
      {children}
    </dialog>
  );
}
