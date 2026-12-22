import { useState } from "react";
import { ArrowUpRight, CircleHelp, Pencil, Plus, Trash2 } from "lucide-react";
import { apiClient } from "../api/client";
import type { ChartSpec, Dashboard, MetricDefinition, QueryResult } from "../domain/types";
import { dateLabel, interval } from "../lib/format";
import { useI18n } from "../lib/i18n";
import { boards, panelFor, rangesFor, rendererFor } from "../lib/panels";
import { href, useTask, useWorkspace } from "../lib/workspace";
import { Confirm, CopyButton, ErrorLine, IconButton, Modal, Save } from "./common";

export function PanelInfo({
  panel,
  board,
  result,
  error,
}: {
  panel: ChartSpec;
  board?: Dashboard;
  result?: QueryResult;
  error?: string;
}) {
  const { l, locale, intlLocale, tx } = useI18n();
  const { data, admin, reload, notify } = useWorkspace();
  const [open, setOpen] = useState<"info" | "edit" | "delete">();
  const close = () => setOpen(undefined);
  const metric = data.metrics.find((m) => m.id === panel.query.metric || m.key === panel.query.metric);
  const source = data.dataSources.find((s) => s.id === panel.query.dataSourceId);
  const raw = JSON.stringify(panel, null, 2);
  return (
    <>
      <IconButton
        className="info-button"
        label={l("查看面板信息", "Panel details") + " · " + tx(panel.title)}
        onClick={() => setOpen("info")}
      >
        <CircleHelp />
      </IconButton>
      {open === "info" && (
        <Modal title={tx(panel.title)} close={close}>
          <p className="explain">{tx(panel.description || metric?.description)}</p>
          <ErrorLine text={error} />
          <dl className="facts">
            {source && (
              <div>
                <dt>{l("数据源", "Source")}</dt>
                <dd>
                  <a className="link" href={href("sources", source.id)}>
                    {tx(source.name)}
                    <ArrowUpRight />
                  </a>
                </dd>
              </div>
            )}
            {metric && (
              <div>
                <dt>{l("指标", "Metric")}</dt>
                <dd>
                  <a className="link" href={href("metrics", metric.id)} onClick={close}>
                    {tx(metric.name)}
                    <ArrowUpRight />
                  </a>
                </dd>
              </div>
            )}
            <div>
              <dt>{l("刷新间隔", "Refresh")}</dt>
              <dd>{interval(panel.query.refreshIntervalMs, locale === "zh")}</dd>
            </div>
            <div>
              <dt>{l("查询时间", "Queried")}</dt>
              <dd>{dateLabel(result?.meta.generatedAt, intlLocale)}</dd>
            </div>
            <div>
              <dt>{l("记录数", "Records")}</dt>
              <dd>{result?.rows.length ?? "—"}</dd>
            </div>
          </dl>
          {!!result?.meta.warnings?.length && (
            <ul className="warnings">
              {result.meta.warnings.map((warning, i) => (
                <li key={i}>{warning}</li>
              ))}
            </ul>
          )}
          <details className="spec">
            <summary>{l("面板配置", "Panel configuration")}</summary>
            <pre>{raw}</pre>
            <CopyButton value={raw} />
          </details>
          {board && admin && (
            <div className="actions">
              <button className="btn quiet negative" onClick={() => setOpen("delete")}>
                <Trash2 />
                {l("移除面板", "Remove")}
              </button>
              <button className="btn primary" onClick={() => setOpen("edit")}>
                <Pencil />
                {l("编辑面板", "Edit panel")}
              </button>
            </div>
          )}
        </Modal>
      )}
      {board && admin && open === "edit" && <PanelEditor board={board} panel={panel} close={close} />}
      {board && admin && open === "delete" && (
        <Confirm
          title={l("移除面板？", "Remove panel?")}
          close={close}
          action={async () => {
            await apiClient.removePanel(board.id, panel.id);
            await reload();
            notify(l("已移除面板", "Panel removed"));
          }}
        >
          {l(
            "将从看板移除该面板，原始数据和指标会保留。",
            "The panel will be removed from this dashboard. Its data and metrics will be kept.",
          )}
        </Confirm>
      )}
    </>
  );
}

export function PanelEditor({
  board,
  panel,
  initial,
  close,
}: {
  board?: Dashboard;
  panel?: ChartSpec;
  initial?: MetricDefinition;
  close: () => void;
}) {
  const { data, reload, notify, refresh } = useWorkspace();
  const { l, tx, locale } = useI18n();
  const task = useTask();
  const list = boards(data);
  const [boardId, chooseBoard] = useState(board?.id ?? data.dashboard.id);
  const dashboard = list.find((d) => d.id === boardId) ?? list[0];
  const [metricKey, chooseMetric] = useState(
    initial?.key ??
      panel?.query.metric ??
      data.metrics.find((m) => m.dataSourceId === dashboard.dataSourceId)?.key ??
      data.metrics[0]?.key,
  );
  const metric = data.metrics.find((m) => m.key === metricKey || m.id === metricKey);
  const [title, setTitle] = useState(panel?.title ?? "");
  const [refreshMs, setRefresh] = useState(panel?.query.refreshIntervalMs);
  const [range, changeRange] = useState(panel?.query.timeRange ?? dashboard.defaultTimeRange);
  const [bars, setBars] = useState(panel?.style?.seriesStyle === "bar");
  const preset = metric && panelFor(metric, data, dashboard);
  const current = panel && metric && [metric.key, metric.id].includes(panel.query.metric) ? panel : preset;
  const isTrend = current?.renderer === "lightweight-timeseries";
  const supportsPeriod = isTrend || metricKey === "aggregate_revenue_entries";
  const ranges = rangesFor(metricKey, locale === "zh");
  const selected = ranges.find((r) => r.value === range)?.value ?? "1m";
  const intervalMs = refreshMs ?? preset?.query.refreshIntervalMs ?? 60000;
  return (
    <Modal title={panel ? l("编辑面板", "Edit panel") : l("添加面板", "Add panel")} close={close} busy={task.busy}>
      <form
        className="fields"
        onSubmit={(e) => {
          e.preventDefault();
          void task.run(async () => {
            if (!metric || !current) throw new Error(l("请选择指标", "Choose a metric"));
            const { id: _id, ...spec } = current;
            await apiClient.savePanel(
              dashboard.id,
              {
                ...spec,
                title: title.trim() || metric.name,
                layout: panel?.layout ?? spec.layout,
                query: {
                  ...spec.query,
                  timeRange: supportsPeriod ? selected : spec.query.timeRange,
                  refreshIntervalMs: intervalMs,
                },
                ...(isTrend && { style: { ...spec.style, seriesStyle: bars ? "bar" : "area" } }),
              },
              panel?.id,
            );
            close();
            await reload();
            refresh();
            notify(panel ? l("面板已更新", "Panel updated") : l("面板已添加", "Panel added"));
            if (!board) location.hash = href("overview", dashboard.id);
          });
        }}
      >
        {!board && (
          <label>
            {l("目标看板", "Dashboard")}
            <select value={boardId} onChange={(e) => chooseBoard(e.target.value)}>
              {list.map((d) => (
                <option key={d.id} value={d.id}>
                  {tx(d.name)}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          {l("指标", "Metric")}
          <select
            value={metric?.key ?? ""}
            required
            onChange={(e) => {
              chooseMetric(e.target.value);
              setRefresh(undefined);
              setTitle("");
            }}
          >
            {data.dataSources.map((source) => {
              const metrics = data.metrics.filter((m) => m.dataSourceId === source.id);
              return metrics.length ? (
                <optgroup key={source.id} label={tx(source.name)}>
                  {metrics.map((m) => (
                    <option key={m.id} value={m.key}>
                      {tx(m.name)} · {tx(source.name)}
                    </option>
                  ))}
                </optgroup>
              ) : null;
            })}
          </select>
        </label>
        <label>
          {l("面板标题", "Panel title")}
          <input
            value={title}
            maxLength={100}
            placeholder={tx(metric?.name)}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <div className="pair">
          <label>
            {l("展示类型", "Display")}
            {isTrend ? (
              <select value={bars ? "bar" : "line"} onChange={(e) => setBars(e.target.value === "bar")}>
                <option value="line">{l("折线图", "Line chart")}</option>
                <option value="bar">{l("柱状图", "Bar chart")}</option>
              </select>
            ) : (
              <input
                disabled
                value={rendererFor(metricKey) === "table" ? l("明细表", "Table") : l("数值", "Value")}
              />
            )}
          </label>
          <label>
            {l("刷新间隔", "Refresh interval")}
            <select value={intervalMs} onChange={(e) => setRefresh(Number(e.target.value))}>
              {[...new Set([60000, 300000, 900000, 3600000, intervalMs])]
                .sort((a, b) => a - b)
                .map((ms) => (
                  <option key={ms} value={ms}>
                    {interval(ms, locale === "zh")}
                  </option>
                ))}
            </select>
          </label>
        </div>
        {supportsPeriod && (
          <label>
            {l("默认时间范围", "Default period")}
            <select value={selected} onChange={(e) => changeRange(e.target.value as typeof range)}>
              {ranges.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <ErrorLine text={task.error} />
        <div className="actions">
          <button type="button" className="btn" onClick={close} disabled={task.busy}>
            {l("取消", "Cancel")}
          </button>
          <Save busy={task.busy} />
        </div>
      </form>
    </Modal>
  );
}

export function AddPanel({ board, initial }: { board?: Dashboard; initial?: MetricDefinition }) {
  const { admin, data } = useWorkspace();
  const { l } = useI18n();
  const [open, setOpen] = useState(false);
  if (!admin || !data.metrics.length) return null;
  return (
    <>
      <button className={board ? "btn" : "btn primary"} onClick={() => setOpen(true)}>
        <Plus />
        {board ? l("添加面板", "Add panel") : l("添加到看板", "Add to dashboard")}
      </button>
      {open && <PanelEditor board={board} initial={initial} close={() => setOpen(false)} />}
    </>
  );
}
