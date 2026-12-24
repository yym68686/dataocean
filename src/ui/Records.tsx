import { useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, Download } from "lucide-react";
import type { ChartSpec, Dashboard, QueryColumn, QueryResult, QueryRow } from "../domain/types";
import { usePanelQuery } from "../hooks/usePanelQuery";
import { useI18n } from "../lib/i18n";
import { useDisplayCurrency } from "../lib/displayCurrency";
import {
  convertMetricValue,
  dateLabel,
  downloadCsv,
  exportRecords,
  formatMetricValue,
  rawCurrency,
  rowMatches,
} from "../lib/format";
import { rangesFor } from "../lib/panels";
import { useWorkspace } from "../lib/workspace";
import { Busy, Caution, Empty, ErrorLine, IconButton, Mark, Pagination, SearchField, Select } from "./common";
import { PanelInfo } from "./PanelTools";
import "../styles/panels.css";

type RecordsProps = { panel: ChartSpec; board?: Dashboard };

export function Records({ panel, board }: RecordsProps) {
  const { l, locale } = useI18n();
  const [range, setRange] = useState<ChartSpec["query"]["timeRange"]>();
  const key = panel.query.metric;
  const timeRange = range ?? panel.query.timeRange;
  const controls = ["aggregate_revenue_entries", "hanfupay_recent_orders", "morlane_recent_orders"].includes(
    key,
  ) && (
    <Select
      label={l("明细时间范围", "Record period")}
      value={timeRange}
      change={(value) => setRange(value as typeof timeRange)}
      items={rangesFor(key, locale === "zh")}
    />
  );
  const active = { ...panel, query: { ...panel.query, timeRange } };
  return <RecordsResult key={timeRange} panel={active} board={board} controls={controls} />;
}

function RecordsResult({ panel, board, controls }: RecordsProps & { controls: React.ReactNode }) {
  const { tx, l } = useI18n();
  const { currencyFormatOptions } = useDisplayCurrency();
  const { revision } = useWorkspace();
  const { result, error, retry } = usePanelQuery(panel, revision);
  const [term, search] = useState("");
  const [order, sort] = useState({ key: "", asc: false });
  const [page, setPage] = useState(0);
  const size = 10;
  const rows =
    result?.rows.filter(
      (row) =>
        rowMatches(row, term) ||
        tx(String(row.provider)).includes(term.trim()) ||
        tx(String(row.channel ?? "")).includes(term.trim()),
    ) ?? [];
  if (order.key)
    rows.sort((a, b) => {
      const x = a[order.key],
        y = b[order.key];
      if (x == null || y == null) return Number(x == null) - Number(y == null);
      return (
        (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y))) *
        (order.asc ? 1 : -1)
      );
    });
  const active = Math.min(page, Math.max(0, Math.ceil(rows.length / size) - 1));
  const columns = result?.columns ?? [];
  const warnings = result?.meta.warnings;
  return (
    <section className="card records">
      <header className="panel-head">
        <div className="row panel-title">
          <h2>
            {tx(panel.title)}
            {result && (
              <small>
                {panel.query.metric === "aggregate_revenue_entries" ? l("最近 ", "Latest ") : ""}
                {result.rows.length}
                {l(" 条", "")}
              </small>
            )}
          </h2>
          <PanelInfo panel={panel} board={board} result={result} error={error} />
          <Caution messages={warnings} />
        </div>
        <div className="tools">
          {controls}
          <SearchField
            value={term}
            change={(s) => {
              search(s);
              setPage(0);
            }}
            placeholder={l("搜索明细", "Search records")}
          />
          <IconButton
            label={l("导出当前结果 CSV", "Export results as CSV")}
            disabled={!rows.length}
            className="outline"
            onClick={() => downloadCsv(tx(panel.title), exportRecords(columns, rows, currencyFormatOptions))}
          >
            <Download />
          </IconButton>
        </div>
      </header>
      {result && error && <ErrorLine text={l("正在显示上次结果。", "Showing last results. ") + error} />}
      {result ? (
        rows.length ? (
          <>
            <RecordTable
              result={result}
              rows={rows.slice(active * size, (active + 1) * size)}
              order={order}
              change={(key) => {
                sort({ key, asc: order.key === key ? !order.asc : true });
                setPage(0);
              }}
            />
            <Pagination count={rows.length} page={active} size={size} onPage={setPage} />
          </>
        ) : (
          <Empty title={term ? l("未找到匹配记录", "No matching records") : undefined} />
        )
      ) : error ? (
        <Empty note={error} retry={retry} />
      ) : (
        <Busy />
      )}
    </section>
  );
}

function RecordTable({
  result,
  rows,
  order,
  change,
}: {
  result: QueryResult;
  rows: QueryRow[];
  order: { key: string; asc: boolean };
  change: (key: string) => void;
}) {
  const { intlLocale, tx, l } = useI18n();
  const { currencyFormatOptions } = useDisplayCurrency();
  const display = convertMetricValue(
    1,
    "currency",
    result.columns.find((c) => c.key === "normalized_value")?.unit ?? result.meta.unit,
    currencyFormatOptions,
  ).unit;
  const columns = result.columns.filter(
    (c) =>
      c.key !== "currency" ||
      !result.columns.some((col) => col.key === "amount" || col.format === "currency"),
  );
  function label(col: QueryColumn) {
    if (col.key === "provider") return l("来源", "Provider");
    if (col.key === "normalized_value") return l("折合 ", "In ") + display;
    if (col.key === "amount" && result.meta.dataSource?.kind !== "morlane")
      return l("原币金额", "Original amount");
    return tx(col.label);
  }
  function cell(col: QueryColumn, row: QueryRow) {
    const raw = row[col.key];
    if (raw == null || raw === "") return <span className="muted">—</span>;
    if (col.key === "channel" && (row.provider === "HanfuPay" || result.meta.dataSource?.kind === "hanfupay"))
      return tx(String(raw));
    if (col.key === "provider")
      return (
        <span className="row">
          <Mark kind={String(raw)} />
          <strong>{tx(String(raw))}</strong>
        </span>
      );
    if (col.type === "time") return dateLabel(Number(raw), intlLocale, !!row.received_at_date_only);
    if (col.key === "status") {
      const text = raw === 1 ? l("已支付", "Paid") : tx(String(raw));
      return <span className="badge">{text}</span>;
    }
    if (
      col.key === "amount" ||
      (col.key === "value" &&
        row.currency &&
        result.meta.dataSource?.kind !== "morlane" &&
        col.format === "currency")
    ) {
      return rawCurrency(Number(raw), String(row.currency || col.unit || result.meta.unit), intlLocale, true);
    }
    if (col.format || (col.type === "number" && col.key !== "group_id")) {
      return (
        <strong>
          {formatMetricValue(
            Number(raw),
            col.format,
            col.unit ?? result.meta.unit,
            intlLocale,
            currencyFormatOptions,
          )}
        </strong>
      );
    }
    return <span className="record-text">{String(raw)}</span>;
  }
  const first = (keys: string[]) => keys.map((key) => columns.find((col) => col.key === key)).find(Boolean);
  const identity = first(["provider", "channel", "title", "name", "id"]) ?? columns[0];
  const date = columns.find((col) => col.type === "time");
  const amount = first(["normalized_value", "value", "earned_revenue", "amount", "status"]);
  return (
    <>
      <div className="compact-records">
        <div className="tools compact-order">
          <Select
            label={l("排序字段", "Sort field")}
            items={[
              { value: "", label: l("默认顺序", "Original order") },
              ...columns.map((col) => ({ value: col.key, label: label(col) })),
            ]}
            value={order.key}
            change={(key) => change(key)}
          />
          {!!order.key && (
            <IconButton
              label={order.asc ? l("切换为降序", "Sort descending") : l("切换为升序", "Sort ascending")}
              onClick={() => change(order.key)}
            >
              {order.asc ? <ArrowUp /> : <ArrowDown />}
            </IconButton>
          )}
        </div>
        {rows.map((row, i) => (
          <details key={String(row.id || row.trade_no || row.event_at || i) + i}>
            <summary>
              <div>
                {identity && cell(identity, row)}
                {date && <small>{cell(date, row)}</small>}
              </div>
              <div className="num">
                {amount && cell(amount, row)}
                {amount?.key === "normalized_value" && row.amount != null && row.currency !== display && (
                  <small>{rawCurrency(Number(row.amount), String(row.currency), intlLocale)}</small>
                )}
              </div>
              <ChevronDown />
            </summary>
            <dl className="facts">
              {columns.map((col) => (
                <div key={col.key}>
                  <dt>{label(col)}</dt>
                  <dd>{cell(col, row)}</dd>
                </div>
              ))}
            </dl>
          </details>
        ))}
      </div>
      <div className="table-scroll" tabIndex={0}>
        <table>
          <thead>
            <tr>
              {columns.map((col) => (
                <th
                  key={col.key}
                  className={col.type === "number" ? "num" : ""}
                  aria-sort={order.key !== col.key ? "none" : order.asc ? "ascending" : "descending"}
                >
                  <button className="order" onClick={() => change(col.key)}>
                    {label(col)}
                    {order.key !== col.key ? <ArrowUpDown /> : order.asc ? <ArrowUp /> : <ArrowDown />}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i}>
                {columns.map((col) => (
                  <td key={col.key} className={col.type === "number" ? "num" : ""}>
                    {cell(col, row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
