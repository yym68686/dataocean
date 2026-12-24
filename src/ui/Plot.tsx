import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Pin } from "lucide-react";
import type { Point, Series } from "../lib/panels";
import type { InspectAction, Inspection } from "../lib/inspection";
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
  inspection?: {
    days: number[];
    selection: Inspection;
    dispatch: (action: InspectAction) => void;
  };
};

// Incomplete sources can have gaps. Do not draw a line through unknown amounts.
function segments(points: Point[], dailyGrid: boolean) {
  if (!dailyGrid) return [points];
  const result: Point[][] = [];
  for (const [index, point] of points.entries()) {
    if (!index || point.time - points[index - 1].time > 86400) result.push([]);
    result[result.length - 1].push(point);
  }
  return result;
}

function scale(values: number[]) {
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  const raw = (high - low || 1) / 4;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((n) => n * power >= raw) ?? 10) * power;
  const min = Math.floor(low / step) * step;
  const max = Math.ceil(high / step) * step || (low < 0 ? 0 : 1);
  return {
    min,
    max,
    ticks: Array.from({ length: Math.round((max - min) / step) + 1 }, (_, i) => min + i * step),
  };
}

export function Plot({
  series,
  format,
  title,
  mode = "line",
  daily = true,
  tall = false,
  inspection,
}: Props) {
  const { intlLocale, l } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const id = useId().replaceAll(":", "");
  const [width, resize] = useState(640);
  const [availableHeight, setAvailableHeight] = useState(259);
  const [cursor, setCursor] = useState<number>();
  const gesture = useRef<{ id: number; start: number; before: Inspection; dragged: boolean } | null>(null);
  const dismissed = useRef<number | undefined>(undefined);
  const days = inspection?.days;
  const pinned = !!inspection?.selection.pinned;
  const fill = !!inspection && !tall;
  const height = tall ? 410 : fill ? availableHeight : 259;
  const { times, min, max, ticks } = useMemo(() => {
    const points = series.flatMap((s) => s.points);
    return {
      times: days ?? [...new Set(points.map((p) => p.time))].sort((a, b) => a - b),
      ...scale(points.map((p) => p.value)),
    };
  }, [series, days]);
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    const observer = new ResizeObserver(([entry]) => {
      resize(Math.max(160, Math.floor(entry.contentRect.width)));
      if (fill) setAvailableHeight(Math.max(259, Math.floor(entry.contentRect.height)));
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, [!!times.length, fill]);
  if (!times.length) return <Empty title={l("该时段暂无记录", "No records for this period")} />;

  const first = times[0],
    last = times[times.length - 1];
  const compact = new Intl.NumberFormat(intlLocale, { notation: "compact", maximumSignificantDigits: 3 });
  const date = (time: number, full = false) =>
    new Date(time * 1000).toLocaleString(intlLocale, {
      ...(daily ? { timeZone: "UTC" } : {}),
      ...(daily || full || last - first >= 86400 ? { month: "short", day: "numeric" } : {}),
      ...(!daily && (full || last - first < 86400)
        ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }
        : {}),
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
  const ticksX = Array.from({ length: count }, (_, i) => {
    const fraction = i / Math.max(count - 1, 1);
    return days ? days[Math.round(fraction * (days.length - 1))] : first + (last - first) * fraction;
  });
  const current = inspection ? inspection.selection.time : cursor != null ? times[cursor] : undefined;
  const active =
    current == null
      ? []
      : series.flatMap((s) => {
          const point = s.points.find((p) => p.time === current);
          return point ? [{ name: s.name, color: s.color, value: point.value }] : [];
        });
  const tipX = current != null ? x(current) : 0;
  const tipWidth = Math.min(215, width - 14);
  const tipLeft = Math.min(
    width - tipWidth,
    Math.max(0, tipX > width * 0.55 ? tipX - tipWidth - 15 : tipX + 15),
  );
  return (
    <div
      className={fill ? "plot plot-fill" : "plot"}
      ref={ref}
      tabIndex={0}
      role="group"
      aria-label={
        title +
        (inspection
          ? l(
              "，按左右方向键选择日期，回车锁定或解锁，Esc 恢复整个时段",
              ". Use arrow keys to explore days, Enter to pin or unpin and Escape to return to the full period.",
            )
          : l("，按左右方向键浏览", ". Use left and right arrows to explore."))
      }
      onKeyDown={(e) => {
        if (e.key === "Escape" && current != null) {
          if (inspection) {
            e.preventDefault();
            dismissed.current = current;
            inspection.dispatch({ type: "clear" });
          }
          setCursor(undefined);
          return;
        }
        if (inspection && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          if (!e.repeat) choose(current ?? last);
          return;
        }
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
        e.preventDefault();
        dismissed.current = undefined;
        const index = current == null ? undefined : times.indexOf(current);
        const next =
          e.key === "Home"
            ? 0
            : e.key === "End"
              ? times.length - 1
              : e.key === "ArrowLeft"
                ? Math.max(0, (index ?? times.length) - 1)
                : Math.min(times.length - 1, (index ?? -1) + 1);
        if (inspection) inspection.dispatch({ type: "navigate", time: times[next] });
        else setCursor(next);
      }}
      onPointerLeave={(e) => {
        dismissed.current = undefined;
        if (e.pointerType !== "touch") {
          gesture.current = null;
          leave();
        }
      }}
      onBlur={leave}
      onPointerMove={(e) => {
        if (!inspection) return setCursor(nearest(e.clientX));
        if (!e.isPrimary) return;
        if (e.pointerType === "touch") {
          const drag = gesture.current;
          if (!drag || drag.id !== e.pointerId) return;
          if (!drag.dragged && Math.abs(e.clientX - drag.start) < 5) return;
          drag.dragged = true;
          inspection.dispatch({ type: "pin", time: times[nearest(e.clientX)] });
        } else if (!pinned) {
          const time = times[nearest(e.clientX)];
          if (dismissed.current === time) return;
          dismissed.current = undefined;
          inspection.dispatch({ type: "preview", time });
        }
      }}
      onPointerDown={(e) => {
        if (!inspection) return setCursor(nearest(e.clientX));
        if (!e.isPrimary || e.button !== 0) return;
        gesture.current = { id: e.pointerId, start: e.clientX, before: inspection.selection, dragged: false };
        if (e.pointerType === "touch") e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerUp={(e) => {
        const drag = gesture.current;
        if (!inspection || !drag || drag.id !== e.pointerId) return;
        gesture.current = null;
        const time = times[nearest(e.clientX)];
        if (drag.dragged) inspection.dispatch({ type: "pin", time });
        else choose(time);
      }}
      onPointerCancel={(e) => {
        const drag = gesture.current;
        if (drag?.id !== e.pointerId) return;
        gesture.current = null;
        inspection?.dispatch({ type: "restore", selection: drag.before });
      }}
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
          const end = points[points.length - 1];
          return (
            <g key={name}>
              {segments(points, !!inspection).map((segment) => {
                const start = segment[0].time,
                  stop = segment[segment.length - 1].time;
                const path = segment
                  .map(
                    ({ time, value }, i) => (i ? "L" : "M") + x(time).toFixed(2) + " " + y(value).toFixed(2),
                  )
                  .join(" ");
                return (
                  <g key={start}>
                    {series.length === 1 && (
                      <path d={path + ` L${x(stop)} ${y(0)} L${x(start)} ${y(0)} Z`} fill={`url(#${id})`} />
                    )}
                    <path
                      d={path}
                      stroke={color}
                      fill="none"
                      strokeWidth={points.length > 130 ? 1.8 : 2.5}
                      strokeLinejoin="round"
                      strokeLinecap="round"
                    />
                    {segment.length === 1 && points.length >= 15 && (
                      <circle cx={x(start)} cy={y(segment[0].value)} r="3" fill={color} />
                    )}
                  </g>
                );
              })}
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
            <line
              x1={tipX}
              x2={tipX}
              y1={top}
              y2={bottom}
              stroke={pinned ? "var(--accent)" : "var(--muted)"}
              strokeDasharray={pinned ? undefined : "3 4"}
            />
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
          <small className="tip-date">
            {date(current, true)}
            {inspection &&
              (pinned ? (
                <span>
                  <Pin />
                  {l("已锁定", "Pinned")}
                </span>
              ) : (
                <span>{l("点击锁定", "Click to pin")}</span>
              ))}
          </small>
          {inspection && !active.length && <div>{l("当天数据不可用", "No data for this day")}</div>}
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

  function leave() {
    if (inspection) inspection.dispatch({ type: "leave" });
    else setCursor(undefined);
  }

  function choose(time: number) {
    dismissed.current = pinned && current === time ? time : undefined;
    inspection?.dispatch({ type: "choose", time });
  }

  function nearest(clientX: number) {
    const target = clientX - ref.current!.getBoundingClientRect().left;
    if (days && times.length > 1) {
      const fraction = (target - x(first)) / (x(last) - x(first));
      return Math.round(Math.max(0, Math.min(1, fraction)) * (times.length - 1));
    }
    return times.reduce(
      (best, time, i) => (Math.abs(x(time) - target) < Math.abs(x(times[best]) - target) ? i : best),
      0,
    );
  }
}
