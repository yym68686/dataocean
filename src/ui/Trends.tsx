import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { ChartColumn, ChartSpline, Expand, Pin, X } from "lucide-react";
import type { ChartSpec, Dashboard, QueryResult, TimeRange } from "../domain/types";
import { usePanelQuery } from "../hooks/usePanelQuery";
import { useI18n } from "../lib/i18n";
import { useDisplayCurrency } from "../lib/displayCurrency";
import { convertMetricValue, formatMetricValue } from "../lib/format";
import { useWorkspace } from "../lib/workspace";
import { makeSeries, rangesFor, revenueCalendar, splitRevenue, type RevenuePart } from "../lib/panels";
import { inspectDay, noInspection } from "../lib/inspection";
import { Busy, Caution, Empty, ErrorLine, IconButton, Modal } from "./common";
import { PanelInfo } from "./PanelTools";
import { Plot } from "./Plot";
import "../styles/panels.css";

type Props = { panel: ChartSpec; board?: Dashboard };

export function Trends({ panel, board }: Props) {
  const { locale } = useI18n();
  const [period, setPeriod] = useState<TimeRange>();
  const [mode, setMode] = useState<"bar" | "line">();
  const ranges = rangesFor(panel.query.metric, locale === "zh");
  const timeRange = ranges.find((r) => r.value === (period ?? panel.query.timeRange))?.value ?? "1m";
  const selected = { ...panel, query: { ...panel.query, timeRange } };
  return (
    <TrendResult
      key={panel.query.dataSourceId + ":" + panel.query.metric + ":" + timeRange}
      panel={selected}
      board={board}
      ranges={ranges}
      setPeriod={setPeriod}
      mode={mode ?? (panel.style?.seriesStyle === "bar" ? "bar" : "line")}
      setMode={setMode}
    />
  );
}

function TrendResult({
  panel,
  board,
  ranges,
  setPeriod,
  mode,
  setMode,
}: Props & {
  ranges: ReturnType<typeof rangesFor>;
  setPeriod: (range: TimeRange) => void;
  mode: "line" | "bar";
  setMode: (mode: "line" | "bar") => void;
}) {
  const { revision } = useWorkspace();
  const { l, tx } = useI18n();
  const { result, error, retry } = usePanelQuery(panel, revision);
  const { metric, timeRange } = panel.query;
  const [expanded, expand] = useState(false);
  const [selected, select] = useState("");
  const hasTrend =
    result &&
    (result.rows.length > 0 ||
      result.meta.revenueDays?.channels.some(
        (channel) => channel.name !== "Manual" || channel.missingDays.length > 0,
      ));
  const title =
    panel.title === "Daily Revenue by Provider" ? l("收入趋势", "Revenue trend") : tx(panel.title);
  const controls = (
    <div className="switch">
      {ranges.map((r) => (
        <button key={r.value} aria-pressed={timeRange === r.value} onClick={() => setPeriod(r.value)}>
          {r.label}
        </button>
      ))}
    </div>
  );
  const modeButtons = (
    <div className="switch chart-type">
      <button
        aria-label={l("折线图", "Line chart")}
        title={l("折线图", "Line chart")}
        aria-pressed={mode === "line"}
        onClick={() => setMode("line")}
      >
        <ChartSpline />
      </button>
      <button
        aria-label={l("柱状图", "Bar chart")}
        title={l("柱状图", "Bar chart")}
        aria-pressed={mode === "bar"}
        onClick={() => setMode("bar")}
      >
        <ChartColumn />
      </button>
    </div>
  );
  const heading = (
    <header className="panel-head">
      <div className="row panel-title">
        <h2>{title}</h2>
        <PanelInfo panel={panel} board={board} result={result} error={error} />
        <Caution messages={result?.meta.warnings} />
      </div>
      <div className="tools">
        {controls}
        <IconButton label={l("放大图表", "Expand chart")} disabled={!hasTrend} onClick={() => expand(true)}>
          <Expand />
        </IconButton>
      </div>
    </header>
  );
  if (!result || !hasTrend)
    return (
      <section className="card trend-card">
        {heading}
        {!result && !error ? (
          <Busy />
        ) : error ? (
          <Empty note={error} retry={retry} />
        ) : (
          <Empty title={l("该时段暂无记录", "No records for this period")} />
        )}
      </section>
    );
  return (
    <TrendBody
      {...{ panel, result, title, heading, error, mode, expanded, expand, selected, select, modeButtons }}
      breakdown={metric === "aggregate_revenue_trend" || metric === "sub2api_profit_trend"}
      rangeTitle={ranges.find((r) => r.value === timeRange)!.label}
    />
  );
}

function TrendBody({
  panel,
  result,
  title,
  heading,
  error,
  mode,
  expanded,
  expand,
  selected,
  select,
  modeButtons,
  breakdown,
  rangeTitle,
}: {
  panel: ChartSpec;
  result: QueryResult;
  title: string;
  heading: React.ReactNode;
  error?: string;
  mode: "line" | "bar";
  expanded: boolean;
  expand: (v: boolean) => void;
  selected: string;
  select: (v: string) => void;
  modeButtons: React.ReactNode;
  breakdown: boolean;
  rangeTitle: string;
}) {
  const { l, tx, intlLocale } = useI18n();
  const { currencyFormatOptions } = useDisplayCurrency();
  const { metric, timeRange } = panel.query;
  const { format, unit } = result.meta.metric;
  const converted = convertMetricValue(1, format, result.meta.unit || unit, currencyFormatOptions);
  const fmt = (v: number) => formatMetricValue(v, format, converted.unit, intlLocale);
  const series = useMemo(
    () => makeSeries(result.rows, title, converted.value),
    [result.rows, title, converted.value],
  );
  const calendar = useMemo(
    () =>
      metric === "aggregate_revenue_trend" && result.meta.revenueDays
        ? revenueCalendar(series, result.meta.revenueDays)
        : undefined,
    [series, metric, result.meta.revenueDays],
  );
  const [selection, dispatch] = useReducer(inspectDay, noInspection);
  const rowRef = useRef<HTMLDivElement>(null);
  const current = selection.time;
  useEffect(() => {
    if (current != null && !calendar?.days.includes(current)) dispatch({ type: "clear" });
  }, [current, calendar]);
  useEffect(() => {
    if (!selection.pinned) return;
    function unpin(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const dialog = document.querySelector("dialog[open]");
      if (dialog && !rowRef.current?.contains(dialog)) return;
      event.preventDefault();
      dispatch({ type: "clear" });
    }
    window.addEventListener("keydown", unpin);
    return () => window.removeEventListener("keydown", unpin);
  }, [selection.pinned]);
  const period = useMemo(
    () => (calendar ? { total: calendar.total, ...calendar.at() } : splitRevenue(series)),
    [calendar, series],
  );
  const { total } = period;
  const { parts, sum, reported } = calendar?.at(current) ?? period;
  const selectedSeries = calendar
    ? calendar.parts.find((s) => s.name === selected && s.points.length)
    : series.find((s) => s.name === selected);
  const choose = (name: string) => select(selected === name ? "" : name);
  const separate = breakdown && total && parts.length > 0;
  const lines = useMemo(() => {
    const display = selectedSeries ? [selectedSeries] : separate ? [total] : series;
    return display.map((s) => ({ ...s, name: tx(s.name) }));
  }, [selectedSeries, separate, total, series, tx]);
  const daily =
    ["1m", "all"].includes(timeRange) ||
    (timeRange === "1w" && /^(aggregate|sub2api|nl2pcb|hanfupay|morlane)_/.test(metric));
  const plot = (tall = false) => (
    <Plot
      series={lines}
      format={fmt}
      title={title}
      mode={mode}
      daily={daily}
      tall={tall}
      inspection={calendar && { days: calendar.days, selection, dispatch }}
    />
  );
  const dayLabel =
    current == null
      ? undefined
      : new Date(current * 1000).toLocaleDateString(intlLocale, {
          month: "short",
          day: "numeric",
          timeZone: "UTC",
        });
  const composition = separate && (
    <Composition
      parts={parts}
      selected={selectedSeries?.name}
      choose={choose}
      format={fmt}
      sum={sum}
      reported={reported}
      rangeTitle={rangeTitle}
      dayLabel={dayLabel}
      pinned={selection.pinned}
      restore={() => dispatch({ type: "clear" })}
      linked={!!calendar}
    />
  );
  const legend = (
    <div className="plot-options">
      <div className="plot-legend">
        {separate || series.length === 1 ? (
          <>
            <span className="inline">
              <i className="swatch" style={{ background: lines[0].color }} />
              {lines[0].name}
            </span>
            {format === "currency" && <small>{converted.unit}</small>}
            {metric === "manual_revenue_trend" && <small>{l("累计", "Cumulative")}</small>}
            {selectedSeries && (
              <button className="link" onClick={() => select("")}>
                {l("显示全部", "Show all")}
              </button>
            )}
          </>
        ) : (
          series.map((s) => (
            <button
              key={s.name}
              onClick={() => choose(s.name)}
              aria-pressed={!selectedSeries || selected === s.name}
            >
              <i className="swatch" style={{ background: s.color }} />
              {tx(s.name)}
            </button>
          ))
        )}
      </div>
      {modeButtons}
    </div>
  );
  return (
    <div className={separate ? "plot-row" : ""} ref={rowRef}>
      <section className="card trend-card">
        {heading}
        {error && <ErrorLine text={l("正在显示上次结果。", "Showing last results. ") + error} />}
        <div className="plot-body">
          {legend}
          {plot()}
        </div>
        {expanded && (
          <Modal
            wide
            title={title + " · " + rangeTitle}
            close={() => {
              dispatch({ type: "leave" });
              expand(false);
            }}
          >
            <div className={calendar ? "plot-row expanded-revenue" : ""}>
              <div>
                {legend}
                {plot(true)}
              </div>
              {calendar && composition}
            </div>
          </Modal>
        )}
      </section>
      {composition}
    </div>
  );
}

function Composition({
  parts,
  selected,
  choose,
  format,
  sum,
  reported,
  rangeTitle,
  dayLabel,
  pinned,
  restore,
  linked,
}: {
  parts: RevenuePart[];
  selected?: string;
  choose: (name: string) => void;
  format: (n: number) => string;
  sum: number;
  reported: number;
  rangeTitle: string;
  dayLabel?: string;
  pinned: boolean;
  restore: () => void;
  linked: boolean;
}) {
  const { l, tx, intlLocale } = useI18n();
  const [focus, setFocus] = useState("");
  const active = parts.find((s) => !s.unavailable && s.name === (focus || selected));
  const detail = linked && !focus ? undefined : active;
  const canSplit = sum > 0 && parts.every((p) => p.value >= 0);
  const percent = (n: number) =>
    (n / sum).toLocaleString(intlLocale, { style: "percent", maximumFractionDigits: 1 });
  let start = 0;
  return (
    <section className={"card composition" + (linked ? " daily-composition" : "")}>
      <header className="panel-head">
        <h2>
          {canSplit || (linked && !sum) ? l("渠道占比", "Revenue mix") : l("渠道收入", "Revenue by channel")}
        </h2>
        {pinned && dayLabel ? (
          <button
            className="mix-date pinned"
            onClick={restore}
            aria-label={l(
              `已锁定 ${dayLabel}，恢复${rangeTitle}`,
              `Pinned ${dayLabel}. Restore ${rangeTitle}`,
            )}
            title={l("解除锁定，恢复" + rangeTitle, "Unpin and restore " + rangeTitle)}
          >
            <Pin />
            {dayLabel}
            <X />
          </button>
        ) : (
          <small className={dayLabel ? "mix-date" : undefined}>{dayLabel ?? rangeTitle}</small>
        )}
      </header>
      <div className="ring">
        <svg viewBox="0 0 160 160" aria-hidden="true">
          <circle fill="none" cx="80" cy="80" r="69" stroke="var(--soft)" strokeWidth="16" />
          {canSplit &&
            parts.map((p) => {
              const span = (p.value / sum) * 100;
              const gap = span === 100 ? 0 : Math.min(0.7, span * 0.16);
              const offset = start;
              start += span;
              if (span <= 0) return null;
              return (
                <circle
                  key={p.name}
                  pathLength="100"
                  cx="80"
                  cy="80"
                  r="69"
                  fill="none"
                  transform="rotate(-90 80 80)"
                  stroke={p.color}
                  strokeWidth={active === p ? 20 : 16}
                  strokeDasharray={`${span - gap} 100`}
                  strokeDashoffset={-offset}
                  opacity={active && p !== active ? 0.45 : 1}
                  onPointerEnter={(e) => {
                    if (e.pointerType !== "touch") setFocus(p.name);
                  }}
                  onPointerLeave={() => setFocus("")}
                  onClick={() => choose(p.name)}
                />
              );
            })}
        </svg>
        <div>
          <small>
            {detail ? tx(detail.name) : dayLabel ? l("当日收入", "Day total") : l("期间收入", "Period total")}
          </small>
          <strong className="value">{format(detail ? detail.value : reported)}</strong>
        </div>
      </div>
      <div className="shares">
        {parts.map((p) => (
          <button
            key={p.name}
            disabled={!!p.unavailable && !p.points.length}
            onPointerEnter={(e) => {
              if (e.pointerType !== "touch") setFocus(p.name);
            }}
            onPointerLeave={() => setFocus("")}
            aria-pressed={selected === p.name}
            onClick={() => choose(p.name)}
          >
            <span>
              <i className="swatch" style={{ background: p.color }} />
              {tx(p.name)}
            </span>
            {p.unavailable ? (
              <small className="mix-unavailable">{l("不可用", "Unavailable")}</small>
            ) : (
              <>
                <strong>
                  {p.partial && (
                    <span
                      className="mix-partial"
                      title={l("只包含已获取的数据", "Only available amounts included")}
                    >
                      {l("部分", "Partial")}
                    </span>
                  )}
                  {format(p.value)}
                </strong>
                {canSplit ? <small>{percent(p.value)}</small> : linked && <small>—</small>}
              </>
            )}
          </button>
        ))}
      </div>
    </section>
  );
}
