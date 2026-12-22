import { useState } from "react";
import { ArrowRight, ChartSpline, Hash, RefreshCw, TableProperties } from "lucide-react";
import type { MetricDefinition } from "../domain/types";
import { useI18n } from "../lib/i18n";
import { boards, panelFor, rendererFor } from "../lib/panels";
import { href, useWorkspace } from "../lib/workspace";
import { CopyButton, Empty, Heading, IconButton, Mark, SearchField, Select } from "../ui/common";
import { MetricList } from "../ui/MetricList";
import { Panel } from "../ui/Panels";
import { AddPanel } from "../ui/PanelTools";
import "../styles/workspace.css";

export default function MetricsPage() {
  const { data, route } = useWorkspace();
  const { tx, l } = useI18n();
  const [term, search] = useState("");
  const [source, choose] = useState("");
  const [style, setStyle] = useState("");
  const metricId = route.parts[0];
  if (metricId) {
    const metric = data.metrics.find((m) => m.id === metricId || m.key === metricId);
    return metric ? (
      <MetricPage metric={metric} />
    ) : (
      <Empty title={l("找不到该指标", "Metric not found")}>
        <a className="btn" href={href("metrics")}>
          {l("返回指标库", "All metrics")}
        </a>
      </Empty>
    );
  }
  const items = data.dataSources
    .filter((s) => data.metrics.some((m) => m.dataSourceId === s.id))
    .map((s) => ({ value: s.id, label: tx(s.name) }));
  const options = [
    { value: "", label: l("全部", "All") },
    { value: "kpi", label: l("数值", "Values"), icon: Hash },
    { value: "lightweight-timeseries", label: l("趋势", "Trends"), icon: ChartSpline },
    { value: "table", label: l("明细", "Tables"), icon: TableProperties },
  ];
  const filtered = data.metrics.filter(
    (m) =>
      (!source || m.dataSourceId === source) &&
      (!style || rendererFor(m.key) === style) &&
      [m.name, m.key, m.field, m.dataSourceId, tx(m.name)]
        .join(" ")
        .toLowerCase()
        .includes(term.trim().toLowerCase()),
  );
  return (
    <>
      <Heading
        title={
          <>
            {l("指标库", "Metrics")}
            <span className="badge">{filtered.length}</span>
          </>
        }
        detail={l(
          "查看计算口径，预览指标并添加到看板。",
          "Explore definitions, preview results and add metrics to a dashboard.",
        )}
      />
      <div className="filters metric-filters">
        <SearchField
          placeholder={l("按指标名称、键或字段搜索", "Find a metric, key or field")}
          value={term}
          change={search}
        />
        <Select
          label={l("数据源", "Source")}
          value={source}
          change={choose}
          items={[{ value: "", label: l("全部数据源", "All sources") }, ...items]}
        />
        <div className="switch">
          {options.map(({ value, label, icon: Icon }) => (
            <button key={value} aria-pressed={style === value} onClick={() => setStyle(value)}>
              {Icon && <Icon />}
              {label}
            </button>
          ))}
        </div>
      </div>
      <MetricList metrics={filtered} />
    </>
  );
}

function MetricPage({ metric }: { metric: MetricDefinition }) {
  const { data, refresh } = useWorkspace();
  const { tx, te, l } = useI18n();
  const source = data.dataSources.find((s) => s.id === metric.dataSourceId);
  const linked = boards(data).filter((b) =>
    b.panels.some((p) => p.query.metric === metric.key || p.query.metric === metric.id),
  );
  const panel = panelFor(metric, data);
  return (
    <>
      <Heading
        title={tx(metric.name)}
        detail={tx(metric.description)}
        back={{ label: l("所有指标", "All metrics"), href: href("metrics") }}
        actions={
          <>
            <IconButton className="outline" label={l("刷新预览", "Refresh preview")} onClick={refresh}>
              <RefreshCw />
            </IconButton>
            <AddPanel initial={metric} />
          </>
        }
      />
      <div className="stack">
        <Panel panel={panel} />
        <div className="pair">
          <section className="card pad">
            <div className="between">
              <h2>{l("指标定义", "Definition")}</h2>
              <CopyButton value={metric.key} />
            </div>
            <dl className="facts">
              <div>
                <dt>{l("指标键", "Key")}</dt>
                <dd>
                  <code>{metric.key}</code>
                </dd>
              </div>
              <div>
                <dt>{l("数值字段", "Value field")}</dt>
                <dd>
                  <code>{metric.field}</code>
                </dd>
              </div>
              <div>
                <dt>{l("时间字段", "Time field")}</dt>
                <dd>
                  <code>{metric.timeField || "—"}</code>
                </dd>
              </div>
              <div>
                <dt>{l("聚合方式", "Aggregation")}</dt>
                <dd>{te("aggregation", metric.aggregation)}</dd>
              </div>
              <div>
                <dt>{l("格式", "Format")}</dt>
                <dd>
                  {te("format", metric.format)} {metric.unit}
                </dd>
              </div>
              <div>
                <dt>{l("维度", "Dimensions")}</dt>
                <dd>{metric.dimensions.join(", ") || "—"}</dd>
              </div>
            </dl>
          </section>
          <div className="stack">
            {source && (
              <a className="card pad row metric-source" href={href("sources", source.id)}>
                <Mark kind={source.kind} />
                <div>
                  <small>{l("数据源", "Source")}</small>
                  <h3>{tx(source.name)}</h3>
                </div>
                <ArrowRight />
              </a>
            )}
            <section className="card link-list">
              <h2>{l("使用此指标的看板", "Used in dashboards")}</h2>
              {linked.length ? (
                linked.map((b) => (
                  <a href={href("overview", b.id)} key={b.id}>
                    {tx(b.name)}
                    <ArrowRight />
                  </a>
                ))
              ) : (
                <p className="pad muted">{l("该指标尚未加入看板", "No linked dashboards")}</p>
              )}
            </section>
          </div>
        </div>
      </div>
    </>
  );
}
