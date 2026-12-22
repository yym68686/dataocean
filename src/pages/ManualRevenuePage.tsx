import { useState } from "react";
import {
  CalendarCheck,
  Download,
  ListChecks,
  PencilLine,
  Plus,
  ReceiptText,
  RefreshCw,
  Trash2,
  Wallet,
} from "lucide-react";
import { apiClient } from "../api/client";
import type { ManualRevenueEntry } from "../domain/types";
import { useDisplayCurrency } from "../lib/displayCurrency";
import { dateLabel, downloadCsv, formatMetricValue, rawCurrency } from "../lib/format";
import { useI18n } from "../lib/i18n";
import { useResource, useWorkspace } from "../lib/workspace";
import { Busy, Caution, Confirm, Empty, Heading, IconButton, Pagination, SearchField, Select } from "../ui/common";
import { EntryEditor } from "../ui/EntryEditor";
import "../styles/workspace.css";

export default function ManualRevenuePage() {
  const { l, intlLocale } = useI18n();
  const { revision, refresh, notify, user, admin } = useWorkspace();
  const { currencyFormatOptions } = useDisplayCurrency();
  const summary = useResource(apiClient.getManualRevenueStatus, String(revision));
  const entries = useResource(() => apiClient.listManualRevenueEntries({ limit: 500 }), String(revision));
  const [edit, setEdit] = useState<ManualRevenueEntry | "new">();
  const [remove, setRemove] = useState<ManualRevenueEntry>();
  const [channel, choose] = useState("");
  const [term, search] = useState("");
  const [page, setPage] = useState(0);
  const status = summary.value;
  const list = entries.value?.entries ?? [];
  const channels = [...new Set(list.map((entry) => entry.channel))].sort();
  const filter = channels.includes(channel) ? channel : "";
  const rows = list.filter(
    (e) =>
      (!filter || e.channel === filter) &&
      [e.channel, e.currency, e.amount, e.note, e.createdByName, dateLabel(e.receivedAt, intlLocale)]
        .join(" ")
        .toLowerCase()
        .includes(term.trim().toLowerCase()),
  );
  const size = 12;
  const active = Math.min(page, Math.max(0, Math.ceil(rows.length / size) - 1));
  const money = (value: number) =>
    formatMetricValue(value, "currency", status?.reportingCurrency, intlLocale, currencyFormatOptions);
  const native = (entry: ManualRevenueEntry) => rawCurrency(entry.amount, entry.currency, intlLocale, true);
  function exportRows() {
    downloadCsv("DataOcean Ledger", [
      ["Received (UTC)", "Channel", "Amount", "Currency", "Note", "Recorded by"],
      ...rows.map((e) => [e.receivedAt, e.channel, e.amount, e.currency, e.note, e.createdByName]),
    ]);
  }
  return (
    <>
      <Heading
        title={l("手动收入", "Revenue ledger")}
        detail={l(
          "记录转账、线下收款和其他收入，自动计入收入概览。",
          "Record transfers and offline payments for your revenue overview.",
        )}
        actions={
          <>
            <IconButton
              label={l("刷新", "Refresh")}
              className="outline"
              disabled={entries.loading || summary.loading}
              onClick={refresh}
            >
              <RefreshCw />
            </IconButton>
            <button className="btn primary" onClick={() => setEdit("new")}>
              <Plus />
              {l("记一笔", "Add revenue")}
            </button>
          </>
        }
      />
      <div className="stack">
        {status ? (
          <section className="card stat-strip">
            <div>
              <span className="tint">
                <Wallet />
              </span>
              <div>
                <small>{l("累计手动收入", "Total recorded")}</small>
                <strong className="number">{money(status.totalRevenue)}</strong>
              </div>
              <Caution messages={status.warnings} />
            </div>
            <div>
              <span className="tint sky">
                <CalendarCheck />
              </span>
              <div>
                <small>{l("今日收入", "Received today")}</small>
                <strong className="number">{money(status.todayRevenue)}</strong>
              </div>
            </div>
            <div>
              <span className="tint gold">
                <ListChecks />
              </span>
              <div>
                <small>{l("累计笔数", "Entries")}</small>
                <strong className="number">{status.entryCount.toLocaleString(intlLocale)}</strong>
              </div>
            </div>
          </section>
        ) : summary.error ? (
          <Empty note={summary.error} retry={summary.reload} />
        ) : (
          <Busy />
        )}
        <section className="card ledger">
          <header className="panel-head">
            <h2>
              {l("收款记录", "Payments")}
              <small>{list.length === 500 ? l("最近 500 条", "Latest 500") : rows.length}</small>
            </h2>
            <div className="tools">
              <SearchField
                value={term}
                change={(s) => {
                  search(s);
                  setPage(0);
                }}
                placeholder={l("搜索渠道、金额或备注", "Search payments")}
              />
              <Select
                label={l("渠道", "Channel")}
                value={filter}
                change={(s) => {
                  choose(s);
                  setPage(0);
                }}
                items={[
                  { value: "", label: l("全部渠道", "All channels") },
                  ...channels.map((s) => ({ value: s, label: s })),
                ]}
              />
              <IconButton
                className="outline"
                label={l("导出 CSV", "Export CSV")}
                onClick={exportRows}
                disabled={!rows.length}
              >
                <Download />
              </IconButton>
            </div>
          </header>
          {entries.error ? (
            <Empty note={entries.error} retry={entries.reload} />
          ) : !entries.value ? (
            <Busy />
          ) : !rows.length ? (
            <Empty
              icon={ReceiptText}
              title={
                list.length
                  ? l("没有匹配的收款记录", "No matching payments")
                  : l("还没有手动收入", "No manual income yet")
              }
            >
              {list.length ? (
                <button
                  className="btn"
                  onClick={() => {
                    search("");
                    choose("");
                  }}
                >
                  {l("清除筛选", "Clear filters")}
                </button>
              ) : (
                <button className="btn" onClick={() => setEdit("new")}>
                  {l("记录第一笔收入", "Record a payment")}
                </button>
              )}
            </Empty>
          ) : (
            <>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>{l("渠道", "Channel")}</th>
                      <th>{l("收款时间", "Received")}</th>
                      <th className="num">{l("原币金额", "Amount")}</th>
                      <th>{l("备注", "Note")}</th>
                      <th>{l("录入人", "Added by")}</th>
                      <th className="num">{l("操作", "Actions")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.slice(active * size, (active + 1) * size).map((entry) => (
                      <tr key={entry.id}>
                        <td>
                          <strong>{entry.channel}</strong>
                        </td>
                        <td>{dateLabel(entry.receivedAt, intlLocale)}</td>
                        <td className="num">
                          <strong>{native(entry)}</strong>
                        </td>
                        <td className={entry.note ? "note" : "note none"}>{entry.note || "—"}</td>
                        <td data-label={l("录入人", "Added by")}>
                          {entry.createdByName ?? entry.createdByEmail ?? "—"}
                        </td>
                        <td className="num">
                          {admin || entry.createdBy === user.id ? (
                            <>
                              <IconButton label={l("编辑收入", "Edit revenue")} onClick={() => setEdit(entry)}>
                                <PencilLine />
                              </IconButton>
                              <IconButton
                                label={l("删除收入", "Delete revenue")}
                                className="danger"
                                onClick={() => setRemove(entry)}
                              >
                                <Trash2 />
                              </IconButton>
                            </>
                          ) : (
                            "—"
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination count={rows.length} page={active} size={size} onPage={setPage} />
            </>
          )}
        </section>
      </div>
      {edit && (
        <EntryEditor
          entry={edit === "new" ? undefined : edit}
          channels={channels}
          close={() => setEdit(undefined)}
        />
      )}
      {remove && (
        <Confirm
          title={l("删除这笔收入？", "Delete payment?")}
          close={() => setRemove(undefined)}
          action={async () => {
            await apiClient.deleteManualRevenueEntry(remove.id);
            refresh();
            notify(l("已删除收入记录", "Payment deleted"));
          }}
        >
          {remove.channel} · {native(remove)} · {dateLabel(remove.receivedAt, intlLocale)}
          <br />
          {l("此操作无法撤销，收入汇总会重新计算。", "This is permanent and will change your revenue totals.")}
        </Confirm>
      )}
    </>
  );
}
