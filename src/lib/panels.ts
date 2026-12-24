import type { AppData, ChartSpec, Dashboard, MetricDefinition, PanelRenderer, TimeRange } from "../domain/types";

export function boards(data: AppData) {
  return data.dashboards?.length ? data.dashboards : [data.dashboard];
}

export function rendererFor(key: string): PanelRenderer {
  if (key.endsWith("_trend")) return "lightweight-timeseries";
  if (key.includes("_recent_") || /_(revenue_entries|channel_breakdown)$/.test(key)) return "table";
  return "kpi";
}

export function panelFor(metric: MetricDefinition, data: AppData, dashboard?: Dashboard): ChartSpec {
  const source = data.dataSources.find((s) => s.id === metric.dataSourceId);
  const preset = boards(data)
    .flatMap((b) => b.panels)
    .find((p) => p.query.metric === metric.key && p.query.dataSourceId === metric.dataSourceId);
  const renderer = preset?.renderer ?? rendererFor(metric.key);
  return {
    id: "preview-" + metric.id,
    title: metric.name,
    description: metric.description,
    renderer,
    query: {
      metric: metric.key,
      dataSourceId: metric.dataSourceId,
      timeRange: dashboard?.defaultTimeRange ?? "1m",
      refreshIntervalMs: preset?.query.refreshIntervalMs || source?.refreshIntervalMs || 60000,
    },
    encoding: preset?.encoding ?? { x: "timestamp", y: "value" },
    layout: {
      x: 0,
      y: dashboard?.panels.length ?? 0,
      w: renderer === "kpi" ? 3 : 12,
      h: renderer === "kpi" ? 2 : 5,
    },
  };
}

export function rangesFor(key: string, zh: boolean): { value: TimeRange; label: string }[] {
  const isDaily = /^(aggregate|sub2api|nl2pcb|hanfupay|morlane)_/.test(key) && key.endsWith("_trend");
  const items: { value: TimeRange; label: string }[] = [];
  if (!isDaily)
    items.push({ value: "1h", label: zh ? "1 小时" : "1h" }, { value: "1d", label: zh ? "24 小时" : "24h" });
  if (isDaily && key.startsWith("nl2pcb_")) items.push({ value: "1h", label: zh ? "24 小时" : "24h" });
  items.push(
    { value: "1w", label: zh ? "7 天" : "7D" },
    { value: "1m", label: zh ? "30 天" : "30D" },
    { value: "all", label: key.startsWith("sub2api_") ? (zh ? "全部" : "All") : zh ? "1 年" : "1Y" },
  );
  return items;
}

export const plotColors = [
  "var(--plot)",
  "var(--plot2)",
  "var(--plot3)",
  "var(--plot4)",
  "var(--plot5)",
  "var(--plot6)",
  "var(--plot7)",
  "var(--plot8)",
];
export type Point = { time: number; value: number };
export type Series = { name: string; color: string; points: Point[] };

export function makeSeries(rows: { [key: string]: unknown }[], fallback: string, rate = 1): Series[] {
  const groups = new Map<string, Point[]>();
  // Keep providers visually identifiable when the API changes row order.
  const colors = new Map(
    ["Total", "Yizhifu", "Creem", "Zhupay", "Manual", "Sub2API", "HanfuPay", "Morlane"].map((name, i) => [
      name,
      plotColors[i],
    ]),
  );
  for (const row of rows) {
    const time = Number(row.timestamp);
    const value = Number(row.value) * rate;
    if (row.timestamp == null || row.value == null || !Number.isFinite(time) || !Number.isFinite(value)) continue;
    const name = String(row.series ?? fallback);
    const points = groups.get(name) ?? [];
    points.push({ time, value });
    groups.set(name, points);
  }
  return Array.from(groups.entries(), ([name, points], index) => ({
    name,
    color: colors.get(name) ?? plotColors[index % plotColors.length],
    points: points.sort((a, b) => a.time - b.time),
  }));
}

export function splitRevenue(series: Series[]) {
  const total = series.find((s) => s.name === "Total");
  const parts = series
    .filter((s) => s !== total)
    .map((s) => ({
      ...s,
      value: s.points.reduce((sum, point) => sum + point.value, 0),
    }))
    .sort((a, b) => b.value - a.value);
  // Older responses may have rounded provider and total amounts separately.
  const sum = parts.reduce((sum, part) => sum + part.value, 0);
  const reported = total?.points.reduce((sum, point) => sum + point.value, 0) ?? sum;
  return { total, parts, sum, reported };
}
