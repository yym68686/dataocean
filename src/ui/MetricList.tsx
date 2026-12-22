import { ArrowUpRight, ChartColumn, Hash, TableProperties } from "lucide-react";
import type { MetricDefinition } from "../domain/types";
import { useI18n } from "../lib/i18n";
import { rendererFor } from "../lib/panels";
import { href, useWorkspace } from "../lib/workspace";
import { Empty } from "./common";
import "../styles/workspace.css";

export function MetricList({ metrics }: { metrics: MetricDefinition[] }) {
  const { l, tx, te } = useI18n();
  const { data } = useWorkspace();
  if (!metrics.length)
    return (
      <div className="card">
        <Empty icon={Hash} title={l("没有匹配的指标", "No matching metrics")} />
      </div>
    );
  return (
    <div className="card metric-list">
      <div className="metric-row">
        <span>{l("指标名称", "Metric")}</span>
        <span>{l("所属来源", "Source")}</span>
        <span>{l("聚合方式", "Aggregation")}</span>
        <span>{l("格式", "Format")}</span>
      </div>
      {metrics.map((metric) => {
        const source = data.dataSources.find((s) => s.id === metric.dataSourceId);
        const renderer = rendererFor(metric.key);
        const Glyph = renderer === "table" ? TableProperties : renderer === "kpi" ? Hash : ChartColumn;
        return (
          <a className="metric-row" key={metric.id} href={href("metrics", metric.id)}>
            <div className="row">
              <span className={renderer === "table" ? "tint sky" : renderer === "kpi" ? "tint" : "tint purple"}>
                <Glyph />
              </span>
              <div>
                <strong>{tx(metric.name)}</strong>
                <small className="mono">{metric.key}</small>
              </div>
            </div>
            <span>{tx(source?.name)}</span>
            <span>{te("aggregation", metric.aggregation)}</span>
            <span>
              <span className="badge">{te("format", metric.format)}</span>
            </span>
            <ArrowUpRight />
          </a>
        );
      })}
    </div>
  );
}
