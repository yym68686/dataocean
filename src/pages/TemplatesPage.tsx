import { useState } from "react";
import { ArrowUpRight, CopyPlus, Layers3, Trash2 } from "lucide-react";
import { apiClient } from "../api/client";
import type { Dashboard } from "../domain/types";
import { useI18n } from "../lib/i18n";
import { boards } from "../lib/panels";
import { href, useTask, useWorkspace } from "../lib/workspace";
import { Confirm, Empty, ErrorLine, Heading, IconButton, Modal, Save, SearchField } from "../ui/common";
import "../styles/workspace.css";

export default function TemplatesPage() {
  const { data, admin, reload, notify } = useWorkspace();
  const { tx, l } = useI18n();
  const [term, search] = useState("");
  const [copy, setCopy] = useState<Dashboard>();
  const [remove, setRemove] = useState<Dashboard>();
  const matches = (name: string) => (tx(name) + " " + name).toLowerCase().includes(term.trim().toLowerCase());
  const list = boards(data).filter((d) => matches(d.name));
  const saved = data.templates.filter((t) => matches(t.name));
  return (
    <>
      <Heading
        title={l("看板模板", "Dashboard templates")}
        detail={
          admin
            ? l(
                "从现有看板创建副本，独立调整面板，共用原数据源。",
                "Start with a copy of an existing dashboard. Panels are independent and data sources stay connected.",
              )
            : l("预览工作区中可用的看板。", "Explore available dashboards in this workspace.")
        }
        actions={<SearchField value={term} change={search} placeholder={l("搜索看板", "Search dashboards")} />}
      />
      <div className="grid3">
        {list.map((d) => {
          const kind = data.dataSources.find((s) => s.id === d.dataSourceId)?.kind ?? "aggregate";
          const night = ["creem", "sub2api", "yizhifu"].includes(kind);
          return (
            <article className="card template" key={d.id}>
              <a className="postcard" data-kind={kind} href={href("overview", d.id)} aria-label={tx(d.name)}>
                <img alt="" src={night ? "/night-watch.webp" : "/first-light.webp"} />
              </a>
              <div className="pad">
                <div className="between">
                  <h2>{tx(d.name)}</h2>
                  {d.originDashboardId && <span className="badge">{l("副本", "Copy")}</span>}
                </div>
                <p>{tx(d.description)}</p>
                <div className="between">
                  <span className="inline small">
                    <Layers3 />
                    {d.panels.length} {l("个面板", "panels")}
                  </span>
                  <div className="tools">
                    {admin && d.originDashboardId && d.id !== data.dashboard.id && (
                      <IconButton
                        label={l("删除副本", "Delete copy")}
                        className="danger"
                        onClick={() => setRemove(d)}
                      >
                        <Trash2 />
                      </IconButton>
                    )}
                    <a className="link" href={href("overview", d.id)}>
                      {l("查看", "Open")}
                      <ArrowUpRight />
                    </a>
                    {admin && (
                      <button className="btn compact" onClick={() => setCopy(d)}>
                        <CopyPlus />
                        {l("复制", "Copy")}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </article>
          );
        })}
        {saved.map((t) => (
          <article key={t.id} className="card pad stack">
            <div className="between">
              <h2>{tx(t.name)}</h2>
              <span className="badge">{tx(t.category)}</span>
            </div>
            <p className="explain">{tx(t.description)}</p>
            <small>
              {t.panels} {l("个面板", "panels")}
            </small>
          </article>
        ))}
      </div>
      {!list.length && !saved.length && <Empty title={l("未找到匹配看板", "No matching dashboards")} />}
      {copy && <Duplicate board={copy} close={() => setCopy(undefined)} />}
      {remove && (
        <Confirm
          title={l("删除看板副本？", "Delete dashboard copy?")}
          close={() => setRemove(undefined)}
          action={async () => {
            await apiClient.removeDashboard(remove.id);
            await reload();
            notify(l("已删除副本", "Copy removed"));
          }}
        >
          {remove.name} ·{" "}
          {l(
            "此副本及其面板会被移除，原看板和源数据将保留。",
            "The copy and its panels will be removed. The original dashboard and its data will be kept.",
          )}
        </Confirm>
      )}
    </>
  );
}

function Duplicate({ board, close }: { board: Dashboard; close: () => void }) {
  const { l, tx } = useI18n();
  const { data, reload, notify } = useWorkspace();
  const task = useTask();
  const [name, change] = useState(tx(board.name) + l(" 副本", " copy"));
  return (
    <Modal title={l("复制看板", "Copy dashboard")} close={close} busy={task.busy}>
      <form
        className="fields"
        onSubmit={(e) => {
          e.preventDefault();
          void task.run(async () => {
            if (
              !name.trim() ||
              boards(data).some((item) => item.name === name.trim() || tx(item.name) === name.trim())
            ) {
              throw new Error(l("请输入一个未使用的名称。", "Enter a unique dashboard name."));
            }
            const { id, ...copy } = board;
            const created = await apiClient.createDashboard({
              ...copy,
              name: name.trim(),
              originDashboardId: id,
              panels: board.panels.map((panel) => ({ ...panel, id: "panel-" + crypto.randomUUID() })),
            });
            await reload();
            close();
            location.hash = href("overview", created.id);
            notify(l("已创建看板", "Dashboard created"));
          });
        }}
      >
        <label>
          {l("新看板名称", "Dashboard name")}
          <input data-autofocus required value={name} maxLength={90} onChange={(e) => change(e.target.value)} />
        </label>
        <p className="small">{l("副本将在工作区内共享。", "The copy will be shared with your workspace.")}</p>
        <ErrorLine text={task.error} />
        <div className="actions">
          <button className="btn" type="button" onClick={close} disabled={task.busy}>
            {l("取消", "Cancel")}
          </button>
          <Save busy={task.busy} label={l("创建副本", "Create copy")} />
        </div>
      </form>
    </Modal>
  );
}
