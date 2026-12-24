import { useCallback, useState } from "react";
import { CalendarDays, Check, ChevronDown, CreditCard, Layers3, Plus, RefreshCw } from "lucide-react";
import { apiClient } from "../api/client";
import { useI18n } from "../lib/i18n";
import { PanelActivity } from "../hooks/usePanelQuery";
import { boards } from "../lib/panels";
import { href, useResource, useWorkspace } from "../lib/workspace";
import { Busy, Empty, Heading, IconButton, Mark, Modal } from "../ui/common";
import { Panel, isSummary, Summaries } from "../ui/Panels";
import { AddPanel } from "../ui/PanelTools";
import { EntryEditor } from "../ui/EntryEditor";

export default function DashboardPage() {
  const { route, data, refresh } = useWorkspace();
  const { l, tx, intlLocale } = useI18n();
  const [open, show] = useState<"switch" | "entry">();
  const [pending, setPending] = useState(0);
  const track = useCallback(() => {
    setPending((n) => n + 1);
    return () => setPending((n) => n - 1);
  }, []);
  const spinning = pending > 0;
  const list = boards(data);
  const board = route.parts[0] ? list.find((item) => item.id === route.parts[0]) : data.dashboard;
  if (!board)
    return (
      <Empty title={l("看板不存在", "Dashboard not found")}>
        <a className="btn" href={href("overview")}>
          {l("返回概览", "Back to overview")}
        </a>
      </Empty>
    );
  const summaries = board.panels.filter(isSummary);
  const rest = board.panels.filter((p) => !isSummary(p));
  const date = new Date().toLocaleDateString(intlLocale, {
    month: "long",
    day: "numeric",
    year: "numeric",
    weekday: "long",
  });
  const source = data.dataSources.find((s) => s.id === board.dataSourceId);
  const close = () => show(undefined);
  const panels = (
    <PanelActivity.Provider value={track}>
      <div className="stack dashboard" aria-busy={spinning}>
        <Summaries panels={summaries} board={board} />
        {rest.map((panel) => (
          <Panel key={panel.id} panel={panel} board={board} />
        ))}
        {!board.panels.length && (
          <div className="card">
            <Empty icon={Layers3} title={l("此看板还没有面板", "No panels on this dashboard")}>
              <a href={href("metrics")} className="btn">
                {l("浏览指标库", "Browse metrics")}
              </a>
            </Empty>
          </div>
        )}
      </div>
    </PanelActivity.Provider>
  );
  return (
    <>
      <Heading
        title={
          <button
            className="board-title"
            aria-haspopup="dialog"
            title={l("切换看板", "Switch dashboard")}
            onClick={() => show("switch")}
          >
            {tx(board.name)}
            <ChevronDown />
          </button>
        }
        detail={
          <>
            <CalendarDays />
            {date}
            {source && (
              <>
                {" "}
                ·{" "}
                <a className="link" href={href("sources", source.id)}>
                  {tx(source.name)}
                </a>
              </>
            )}
          </>
        }
        actions={
          <>
            <IconButton
              label={l("刷新看板", "Refresh dashboard")}
              className="outline"
              disabled={spinning}
              onClick={refresh}
            >
              <RefreshCw className={spinning ? "spin" : ""} />
            </IconButton>
            <AddPanel board={board} />
            <button className="btn primary" onClick={() => show("entry")}>
              <Plus />
              {l("记一笔", "Add revenue")}
            </button>
          </>
        }
      />
      {(source?.kind === "hanfupay" || source?.kind === "morlane") &&
      board.panels.every((p) => p.query.dataSourceId === source.id) ? (
        <PaymentBoard sourceId={source.id} morlane={source.kind === "morlane"}>
          {panels}
        </PaymentBoard>
      ) : (
        panels
      )}
      {open === "entry" && <EntryEditor close={close} />}
      {open === "switch" && (
        <Modal title={l("切换看板", "Switch dashboard")} close={close}>
          <div className="menu-list boards">
            {list.map((d) => (
              <a
                key={d.id}
                href={href("overview", d.id)}
                onClick={close}
                aria-current={d.id === board.id ? "page" : undefined}
              >
                <Mark kind={data.dataSources.find((s) => s.id === d.dataSourceId)?.kind ?? "aggregate"} />
                <span>
                  {tx(d.name)}
                  <small>
                    {d.panels.length} {l("个面板", "panels")}
                  </small>
                </span>
                {d.id === board.id && <Check />}
              </a>
            ))}
            <a href={href("templates")} className="link">
              <Layers3 />
              {l("浏览看板模板", "Browse templates")}
            </a>
          </div>
        </Modal>
      )}
    </>
  );
}

function PaymentBoard({
  sourceId,
  morlane,
  children,
}: {
  sourceId: string;
  morlane: boolean;
  children: React.ReactNode;
}) {
  const { admin, revision } = useWorkspace();
  const { l } = useI18n();
  const { loading, value } = useResource<{ configured: boolean }>(
    morlane ? apiClient.getMorlaneStatus : apiClient.getHanfuPayStatus,
    sourceId + revision,
  );
  if (loading && !value) return <Busy />;
  // Keep the last imported results available if the status check fails.
  if (value?.configured !== false) return children;
  return (
    <section className="card">
      <Empty
        icon={CreditCard}
        title={
          morlane
            ? l("尚未连接 Morlane", "Morlane is not connected")
            : l("尚未连接汉付 Pay", "HanfuPay is not connected")
        }
        note={
          morlane
            ? l(
                "管理员可在数据源中填写仅读取支付的 live 密钥。",
                "An administrator can connect a live payments:read key in Data sources.",
              )
            : admin
              ? l(
                  "在数据源中填写商户号和密钥，保存后即可查看订单和净收入。",
                  "Connect your merchant account in Data sources to see orders and net revenue.",
                )
              : l(
                  "请管理员在数据源中配置汉付 Pay。",
                  "Ask an administrator to connect HanfuPay in Data sources.",
                )
        }
      >
        <a className="btn primary" href={href("sources", sourceId)}>
          {admin ? l("前往配置", "Set up connection") : l("查看数据源", "View source")}
        </a>
      </Empty>
    </section>
  );
}
