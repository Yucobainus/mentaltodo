import { useId, useMemo, useState } from "react";
import type { Board, BoardActivity } from "../shared/types";
import { boardTimeline } from "../shared/stats";
import type { PerformancePoint } from "../shared/performance";
import { formatDate, percent } from "./ui";

type ChartKind = "clean" | "overdone" | "combined";
const labels = {
  clean: "Чистый результат",
  overdone: "Перевыполнение",
  combined: "Чистый + перевыполнение",
};
function ResultChart({
  series,
  kind,
  selected,
  select,
}: {
  series: PerformancePoint[];
  kind: ChartKind;
  selected: number;
  select: (index: number) => void;
}) {
  const id = useId();
  const latest = series.at(-1),
    current = series[selected];
  const value = (p: PerformancePoint) =>
    kind === "clean"
      ? p.percent
      : kind === "overdone"
        ? p.overdonePercent
        : p.totalPercent;
  const max = Math.max(
    100,
    Math.ceil((Math.max(0, ...series.map(value)) - 1e-8) / 25) * 25,
  );
  const left = 44,
    right = 338,
    top = 14,
    bottom = 166;
  const x = (index: number) =>
    left + (index / Math.max(1, series.length - 1)) * (right - left);
  const y = (value: number) => bottom - (value / max) * (bottom - top);
  const paths = useMemo(() => {
    const line = (values: number[]) =>
      values
        .map(
          (value, index) =>
            `${index ? "L" : "M"}${x(index).toFixed(2)},${y(value).toFixed(2)}`,
        )
        .join(" ");
    const area = (upper: number[], lower: number[]) =>
      `${line(upper)} ${lower
        .map((_, i) => {
          const index = lower.length - 1 - i;
          return `L${x(index).toFixed(2)},${y(lower[index]).toFixed(2)}`;
        })
        .join(" ")} Z`;
    const clean = series.map((p) => p.percent),
      extra = series.map((p) => p.overdonePercent),
      total = series.map((p) => p.totalPercent),
      zero = series.map(() => 0);
    return {
      clean: line(clean),
      extra: line(extra),
      total: line(total),
      baseArea: area(kind === "overdone" ? extra : clean, zero),
      overArea: area(total, clean),
    };
  }, [series, kind, max]);
  const axis = (value: number) =>
    `${new Intl.NumberFormat("ru", { notation: value >= 1000 ? "compact" : "standard", maximumFractionDigits: 0 }).format(value)}%`;
  return (
    <section className={`result-chart ${kind}`} aria-labelledby={`${id}-title`}>
      <header>
        <h2 id={`${id}-title`}>{labels[kind]}</h2>
        <strong>{percent(latest ? value(latest) : 0)}</strong>
      </header>
      <p>
        {kind === "clean"
          ? "В пределах цели каждого запланированного дня"
          : kind === "overdone"
            ? "Только дополнительный результат сверх цели"
            : "Весь объём: основной и дополнительный результат"}
      </p>
      {series.length ? (
        <svg
          viewBox="0 0 360 200"
          role="img"
          aria-labelledby={`${id}-title ${id}-description`}
          onPointerMove={(event) => {
            const bounds = event.currentTarget.getBoundingClientRect();
            const position =
              ((event.clientX - bounds.left) / bounds.width) * 360;
            select(
              Math.max(
                0,
                Math.min(
                  series.length - 1,
                  Math.round(
                    ((position - left) / (right - left)) * (series.length - 1),
                  ),
                ),
              ),
            );
          }}
        >
          <desc id={`${id}-description`}>
            Накопленный результат с начала доски. Текущее значение{" "}
            {percent(latest ? value(latest) : 0)}. Даты доступны через ползунок
            под графиками.
          </desc>
          {[0, max / 2, max].map((tick) => (
            <g key={tick}>
              <line
                x1={left}
                x2={right}
                y1={y(tick)}
                y2={y(tick)}
                className="chart-grid"
              />
              <text x={left - 7} y={y(tick) + 4} textAnchor="end">
                {axis(tick)}
              </text>
            </g>
          ))}
          {max > 100 && (
            <line
              x1={left}
              x2={right}
              y1={y(100)}
              y2={y(100)}
              className="chart-plan"
            />
          )}
          <path
            d={paths.baseArea}
            className={
              kind === "overdone" ? "chart-extra-area" : "chart-clean-area"
            }
          />
          {kind === "combined" && (
            <path d={paths.overArea} className="chart-extra-area" />
          )}
          {kind !== "overdone" && (
            <path d={paths.clean} className="chart-clean-line" />
          )}
          {kind !== "clean" && (
            <path
              d={kind === "combined" ? paths.total : paths.extra}
              className="chart-extra-line"
            />
          )}
          <line
            x1={x(selected)}
            x2={x(selected)}
            y1={top}
            y2={bottom}
            className="chart-cursor"
          />
          <circle
            cx={x(selected)}
            cy={y(current ? value(current) : 0)}
            r={3.5}
            className={
              kind === "clean" ? "chart-clean-point" : "chart-extra-point"
            }
          />
          <text x={left} y={190}>
            {formatDate(series[0].date)}
          </text>
          <text x={right} y={190} textAnchor="end">
            {formatDate(series.at(-1)!.date)}
          </text>
        </svg>
      ) : (
        <div className="chart-empty">График появится после начала периода</div>
      )}
      <div className="chart-legend">
        {kind !== "overdone" && (
          <span>
            <i className="clean-key" />
            Чистый
          </span>
        )}
        {kind !== "clean" && (
          <span>
            <i className="extra-key" />
            Перевыполнение
          </span>
        )}
      </div>
      {current && (
        <p className="chart-reading">
          {formatDate(current.date)}: {percent(value(current))}
        </p>
      )}
    </section>
  );
}
export function ResultCharts({
  board,
  memberships,
  today,
}: {
  board: Board;
  memberships: BoardActivity[];
  today: string;
}) {
  const series = useMemo(
    () => boardTimeline(board, memberships, today),
    [board, memberships, today],
  );
  const [selectedDate, setSelectedDate] = useState<string>();
  const found = series.findIndex((p) => p.date === selectedDate);
  const index = found < 0 ? Math.max(0, series.length - 1) : found;
  return (
    <div className="result-charts-section">
      <div className="result-charts">
        {(["clean", "overdone", "combined"] as const).map((kind) => (
          <ResultChart
            key={kind}
            kind={kind}
            series={series}
            selected={index}
            select={(index) => setSelectedDate(series[index].date)}
          />
        ))}
      </div>
      <label className="chart-date-control">
        Дата на графиках:{" "}
        {series[index]
          ? formatDate(series[index].date, {
              day: "numeric",
              month: "long",
              year: "numeric",
            })
          : "период ещё не начался"}
        <input
          type="range"
          min={0}
          max={Math.max(0, series.length - 1)}
          step={1}
          value={index}
          disabled={series.length < 2}
          aria-label="Дата на графиках"
          aria-valuetext={
            series[index]
              ? `${formatDate(series[index].date)}: чистый ${percent(series[index].percent)}, перевыполнено ${percent(series[index].overdonePercent)}`
              : "Нет данных"
          }
          onChange={(event) =>
            setSelectedDate(series[Number(event.target.value)].date)
          }
        />
      </label>
      <p className="field-hint">
        Проценты относительно полного плана доски. Перевыполнение видно отдельно
        и не закрывает другие дни или активности. Для однократных активностей
        предел — одна общая цель на период.
      </p>
    </div>
  );
}
