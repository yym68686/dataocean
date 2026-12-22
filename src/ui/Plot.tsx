import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { Series } from "../lib/panels";
import { useI18n } from "../lib/i18n";
import { Empty } from "./common";
import "../styles/plot.css";

type Props = {
  series: Series[];
  format: (amount: number) => string;
  title: string;
  daily?: boolean;
  mode?: "line" | "bar";
  tall?: boolean;
};

function scale(values: number[]) {
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  const raw = (high - low || 1) / 4;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((n) => n * power >= raw) ?? 10) * power;
  const min = Math.floor(low / step) * step;
  const max = Math.ceil(high / step) * step || (low < 0 ? 0 : 1);
  return { min, max, ticks: Array.from({ length: Math.round((max - min) / step) + 1 }, (_, i) => min + i * step) };
}

export function Plot({ series, format, title, mode = "line", daily = true, tall = false }: Props) {
  const { intlLocale, l } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const id = useId().replaceAll(":", "");
  const [width, resize] = useState(640);
  const [cursor, setCursor] = useState<number>();
  const height = tall ? 410 : 259;
  const { times, min, max, ticks } = useMemo(() => {
    const points = series.flatMap((s) => s.points);
    return {
      times: [...new Set(points.map((p) => p.time))].sort((a, b) => a - b),
      ...scale(points.map((p) => p.value)),
    };
  }, [series]);
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    const observer = new ResizeObserver(([entry]) => resize(Math.max(160, Math.floor(entry.contentRect.width))));
    observer.observe(box);
    return () => observer.disconnect();
  }, [!!times.length]);
  if (!times.length) return <Empty title={l("该时段暂无记录", "No records for this period")} />;

  const first = times[0],
    last = times[times.length - 1];
  const compact = new Intl.NumberFormat(intlLocale, { notation: "compact", maximumSignificantDigits: 3 });
  const date = (time: number, full = false) =>
    new Date(time * 1000).toLocaleString(intlLocale, {
      ...(daily ? { timeZone: "UTC" } : {}),
      ...(daily || full || last - first >= 86400 ? { month: "short", day: "numeric" } : {}),
      ...(!daily && (full || last - first < 86400) ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } : {}),
      ...(full ? { year: "numeric" } : {}),
    });
  const left = Math.max(36, ...ticks.map((t) => compact.format(t).length * 7 + 13));
  const top = 12,
    bottom = height - 33,
    right = width - 12;
  const plotWidth = Math.max(20, right - left);
  const minGap = times.length > 1 ? Math.min(...times.slice(1).map((t, i) => t - times[i])) : 1;
  const barWidth = Math.min(36, ((plotWidth * minGap) / (last - first + minGap)) * 0.74);
  const inset = mode === "bar" ? barWidth / 1.6 : 3;
  const x = (time: number) =>
    first === last
      ? (left + right) / 2
      : left + inset + ((time - first) / (last - first)) * (plotWidth - inset * 2);
  const y = (value: number) => top + ((max - value) / (max - min)) * (bottom - top);
  const count = Math.min(times.length, Math.max(2, Math.floor(plotWidth / 85)), 9);
  const ticksX = Array.from({ length: count }, (_, i) => first + ((last - first) * i) / Math.max(count - 1, 1));
  const current = cursor != null ? times[cursor] : undefined;
  const active =
    current == null
      ? []
      : series.flatMap((s) => {
          const point = s.points.find((p) => p.time === current);
          return point ? [{ name: s.name, color: s.color, value: point.value }] : [];
        });
  const tipX = current != null ? x(current) : 0;
  const tipWidth = Math.min(215, width - 14);
  const tipLeft = Math.min(width - tipWidth, Math.max(0, tipX > width * 0.55 ? tipX - tipWidth - 15 : tipX + 15));
  return (
    <div
      className="plot"
      ref={ref}
      tabIndex={0}
      role="group"
      aria-label={title + l("，按左右方向键浏览", ". Use left and right arrows to explore.")}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          setCursor(undefined);
          return;
        }
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
        e.preventDefault();
        if (e.key === "Home") setCursor(0);
        else if (e.key === "End") setCursor(times.length - 1);
        else
          setCursor(
            e.key === "ArrowLeft"
              ? Math.max(0, (cursor ?? times.length) - 1)
              : Math.min(times.length - 1, (cursor ?? -1) + 1),
          );
      }}
      onPointerLeave={(e) => {
        if (e.pointerType !== "touch") setCursor(undefined);
      }}
      onBlur={() => setCursor(undefined)}
      onPointerMove={(e) => move(e.clientX)}
      onPointerDown={(e) => move(e.clientX)}
    >
      <svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
        <defs>
          <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={series[0]?.color} stopOpacity=".27" />
            <stop offset="100%" stopColor={series[0]?.color} stopOpacity=".015" />
          </linearGradient>
        </defs>
        {ticks.map((t) => (
          <g key={t}>
            <text x={left - 10} y={y(t) + 4} textAnchor="end">
              {compact.format(t)}
            </text>
            <line
              x1={left}
              x2={right}
              y1={y(t)}
              y2={y(t)}
              stroke="var(--line)"
              strokeDasharray={t ? "3 4" : undefined}
            />
          </g>
        ))}
        {ticksX.map((time, i) => (
          <text
            key={time}
            x={x(time)}
            y={height - 7}
            textAnchor={count === 1 ? "middle" : !i ? "start" : i === count - 1 ? "end" : "middle"}
          >
            {date(time)}
          </text>
        ))}
        {series.map(({ name, color, points }, index) => {
          if (!points.length) return null;
          if (mode === "bar")
            return (
              <g key={name} fill={color}>
                {points.map((p, i) => {
                  const w = barWidth / series.length;
                  return (
                    <rect
                      key={i}
                      x={x(p.time) - barWidth / 2 + index * w}
                      width={Math.max(0.65, w - 0.6)}
                      y={Math.min(y(0), y(p.value))}
                      height={Math.abs(y(p.value) - y(0))}
                      rx={Math.min(w / 3, 3)}
                      opacity={current != null && current !== p.time ? 0.55 : 0.95}
                    />
                  );
                })}
              </g>
            );
          const path = points
            .map(({ time, value }, i) => (i ? "L" : "M") + x(time).toFixed(2) + " " + y(value).toFixed(2))
            .join(" ");
          const end = points[points.length - 1];
          return (
            <g key={name}>
              {series.length === 1 && (
                <path d={path + ` L${x(end.time)} ${y(0)} L${x(points[0].time)} ${y(0)} Z`} fill={`url(#${id})`} />
              )}
              <path
                d={path}
                stroke={color}
                fill="none"
                strokeWidth={points.length > 130 ? 1.8 : 2.5}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              {points.length < 15 &&
                points.map((p, i) => (
                  <circle
                    key={i}
                    cx={x(p.time)}
                    cy={y(p.value)}
                    r="3"
                    fill={color}
                    stroke="var(--card)"
                    strokeWidth="1.4"
                  />
                ))}
              {current == null && (
                <g fill={color}>
                  <circle r="7" opacity=".15" cx={x(end.time)} cy={y(end.value)} />
                  <circle r="3.5" cx={x(end.time)} cy={y(end.value)} />
                </g>
              )}
            </g>
          );
        })}
        {current != null && (
          <g>
            <line x1={tipX} x2={tipX} y1={top} y2={bottom} stroke="var(--muted)" strokeDasharray="3 4" />
            {active.map((p) => (
              <circle
                key={p.name}
                cx={tipX}
                cy={y(p.value)}
                r="4.5"
                stroke="var(--card)"
                strokeWidth="2"
                fill={p.color}
              />
            ))}
          </g>
        )}
      </svg>
      {current != null && (
        <div className="plot-tip" role="status" style={{ left: tipLeft, width: tipWidth }}>
          <small>{date(current, true)}</small>
          {active.map((p) => (
            <div key={p.name} className="between">
              <span>
                <i className="swatch" style={{ background: p.color }} />
                {p.name}
              </span>
              <b>{format(p.value)}</b>
            </div>
          ))}
        </div>
      )}
    </div>
  );

  function move(clientX: number) {
    if (!ref.current) return;
    const target = clientX - ref.current.getBoundingClientRect().left;
    const index = times.reduce(
      (best, time, i) => (Math.abs(x(time) - target) < Math.abs(x(times[best]) - target) ? i : best),
      0,
    );
    setCursor(index);
  }
}
