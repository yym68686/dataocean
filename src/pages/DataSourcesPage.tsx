import { useEffect, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Database,
  FileStack,
  Gauge,
  LayoutDashboard,
  RefreshCw,
  RotateCw,
  Settings2,
} from "lucide-react";
import type { DataSource } from "../domain/types";
import { sourceReport, syncActions, type Report } from "../lib/connectors";
import { dateLabel, interval } from "../lib/format";
import { useI18n } from "../lib/i18n";
import { boards } from "../lib/panels";
import { href, useResource, useWorkspace } from "../lib/workspace";
import {
  Busy,
  Confirm,
  Empty,
  ErrorLine,
  Heading,
  IconButton,
  Mark,
  SearchField,
  Spinner,
} from "../ui/common";
import { MetricList } from "../ui/MetricList";
import { MorlaneSettings } from "../ui/MorlaneSettings";
import { HanfuPaySettings } from "../ui/HanfuPaySettings";
import "../styles/workspace.css";

export default function DataSourcesPage() {
  const { route, data } = useWorkspace();
  const { l, tx } = useI18n();
  const [term, search] = useState("");
  const [group, choose] = useState("");
  const [reload, increment] = useState(0);
  const [id, tab] = route.parts;
  const sources = data.dataSources;
  const current = sources.find((s) => s.id === id);
  if (id)
    return current ? (
      <SourcePage source={current} tab={tab ?? "overview"} />
    ) : (
      <Empty title={l("找不到数据源", "Source not found")}>
        <a href={href("sources")} className="btn">
          {l("返回数据源", "Back to sources")}
        </a>
      </Empty>
    );
  const groups = [...new Set(sources.map((s) => s.owner).filter(Boolean))];
  const filtered = sources.filter(
    (s) =>
      (!group || s.owner === group) &&
      [s.id, s.name, tx(s.name), s.kind, tx(s.description)]
        .join(" ")
        .toLowerCase()
        .includes(term.trim().toLowerCase()),
  );
  return (
    <>
      <Heading
        title={l("数据源", "Data sources")}
        detail={l(
          "查看每个来源的同步状态、字段和关联指标。",
          "Inspect sync status, fields and metrics for each connection.",
        )}
        actions={
          <button className="btn" onClick={() => increment((n) => n + 1)}>
            <RefreshCw />
            {l("刷新状态", "Refresh status")}
          </button>
        }
      />
      <div className="filters">
        <SearchField placeholder={l("搜索数据源", "Search sources")} value={term} change={search} />
        <div className="switch">
          {["", ...groups].map((g) => (
            <button key={g} aria-pressed={group === g} onClick={() => choose(g)}>
              {g ? tx(g) : l("全部", "All")}
            </button>
          ))}
        </div>
      </div>
      <div className="grid3">
        {filtered.map((source) => (
          <SourceCard key={source.id} source={source} reload={reload} />
        ))}
      </div>
      {!filtered.length && <Empty title={l("未找到数据源", "No sources found")} icon={Database} />}
    </>
  );
}

function SourceCard({ source, reload }: { source: DataSource; reload: number }) {
  const { admin, data } = useWorkspace();
  const { tx, l } = useI18n();
  const report = useResource(() => sourceReport(source, admin), String(reload));
  const count = data.metrics.filter((m) => m.dataSourceId === source.id).length;
  return (
    <a className="card source" href={href("sources", source.id)}>
      <div className="between">
        <Mark kind={source.kind} />
        {report.loading ? (
          <Spinner />
        ) : (
          <StateLabel value={report.value} error={report.error} source={source} />
        )}
      </div>
      <div>
        <h2>
          {tx(source.name)}
          <ArrowUpRight />
        </h2>
        <p>{tx(source.description)}</p>
      </div>
      <footer>
        <span className="inline">
          <FileStack />
          {source.fields.length} {l("字段", "fields")}
        </span>
        <span className="inline">
          <Gauge />
          {count} {l("指标", "metrics")}
        </span>
        <ArrowRight />
      </footer>
    </a>
  );
}

function StateLabel({ value, error, source }: { value?: Report; error?: string; source: DataSource }) {
  const { l, te } = useI18n();
  if (error) return <span className="badge red">{l("状态未知", "Unavailable")}</span>;
  if (value?.configured === false) return <span className="badge">{l("未配置", "Not configured")}</span>;
  if (value?.scheduler?.lastError || value?.warning)
    return (
      <span className="badge gold">
        {value.scheduler?.lastError ? l("同步异常", "Sync error") : l("需检查", "Check source")}
      </span>
    );
  if (source.kind === "aggregate" || source.kind === "manual")
    return <span className="badge green">{l("内置", "Built-in")}</span>;
  if (!value?.configured) return <span className="badge">{te("status", source.status)}</span>;
  return (
    <span className="badge green">
      {value.updated ? l("已接收数据", "Data received") : l("已配置", "Configured")}
    </span>
  );
}

function SourcePage({ source, tab }: { source: DataSource; tab: string }) {
  const { admin, data, notify, refresh } = useWorkspace();
  const { l, tx, te, intlLocale, locale } = useI18n();
  const report = useResource(() => sourceReport(source, admin), source.id);
  const { value, error } = report;
  const [confirm, setConfirm] = useState(false);
  const [editing, setEditing] = useState(false);
  const hanfu = value?.hanfuPay;
  const morlane = value?.morlane;
  const connection = morlane ?? hanfu;
  useEffect(() => {
    if (!connection?.scheduler.enabled || editing || confirm || report.loading) return;
    const timer = window.setTimeout(report.reload, 60000);
    return () => window.clearTimeout(timer);
  }, [connection, editing, confirm, report.loading]);
  const sync = syncActions[source.kind];
  const dashboards = boards(data).filter(
    (d) => d.dataSourceId === source.id || d.panels.some((p) => p.query.dataSourceId === source.id),
  );
  const metrics = data.metrics.filter((m) => m.dataSourceId === source.id);
  const menu = [
    ["overview", l("连接详情", "Connection")],
    ["fields", l("字段", "Fields") + " · " + source.fields.length],
    ["metrics", l("指标", "Metrics") + " · " + metrics.length],
    ["dashboards", l("关联看板", "Dashboards") + " · " + dashboards.length],
  ];
  const target =
    source.kind === "manual"
      ? href("ledger")
      : source.kind === "analytics" && admin
        ? href("acquisition", source.id)
        : dashboards[0]
          ? href("overview", dashboards[0].id)
          : undefined;
  return (
    <>
      <Heading
        back={{ label: l("所有数据源", "All sources"), href: href("sources") }}
        title={
          <>
            <Mark kind={source.kind} />
            {tx(source.name)}
          </>
        }
        detail={tx(source.description)}
        actions={
          <>
            <IconButton
              className="outline"
              label={l("重新检查连接", "Check connection")}
              disabled={report.loading}
              onClick={report.reload}
            >
              <RefreshCw className={report.loading ? "spin" : ""} />
            </IconButton>
            {admin && connection && (
              <button
                className={connection.configured ? "btn" : "btn primary"}
                disabled={report.loading || connection.keyStorage === "unavailable"}
                onClick={() => setEditing(true)}
              >
                <Settings2 />
                {connection.configured
                  ? l("连接设置", "Edit connection")
                  : morlane
                    ? l("配置 Morlane", "Configure Morlane")
                    : l("配置汉付 Pay", "Configure HanfuPay")}
              </button>
            )}
            {admin && sync && value?.configured && (
              <button className="btn" onClick={() => setConfirm(true)}>
                <RotateCw />
                {l("立即同步", "Sync now")}
              </button>
            )}
            {target && !(connection && !connection.configured) && (
              <a className="btn primary" href={target}>
                {source.kind === "manual"
                  ? l("手动收入", "Open ledger")
                  : source.kind === "analytics"
                    ? l("获客分析", "Acquisition")
                    : l("打开看板", "Open dashboard")}
                <ArrowUpRight />
              </a>
            )}
          </>
        }
      >
        <div className="tabs">
          {menu.map(([key, label]) => (
            <a
              key={key}
              href={href("sources", source.id, key)}
              aria-current={tab === key ? "page" : undefined}
            >
              {label}
            </a>
          ))}
        </div>
      </Heading>
      {tab === "fields" ? (
        <section className="card table-scroll">
          <table>
            <thead>
              <tr>
                <th>{l("字段名称", "Field")}</th>
                <th>{l("字段键", "Key")}</th>
                <th>{l("类型", "Type")}</th>
              </tr>
            </thead>
            <tbody>
              {source.fields.map((f) => (
                <tr key={f.key}>
                  <td>
                    <strong>{tx(f.label)}</strong>
                  </td>
                  <td>
                    <code>{f.key}</code>
                  </td>
                  <td>
                    <span className="badge">{f.type}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!source.fields.length && <Empty />}
        </section>
      ) : tab === "metrics" ? (
        <MetricList metrics={metrics} />
      ) : tab === "dashboards" ? (
        <div className="card link-list">
          {dashboards.map((d) => (
            <a key={d.id} href={href("overview", d.id)}>
              <LayoutDashboard />
              {tx(d.name)}
              <small>
                {d.panels.length} {l("个面板", "panels")}
              </small>
              <ArrowRight />
            </a>
          ))}
          {!dashboards.length && (
            <Empty icon={LayoutDashboard} title={l("暂无关联看板", "No linked dashboards")} />
          )}
        </div>
      ) : (
        <div className="pair">
          <section className="card pad">
            <div className="between">
              <h2>{l("连接状态", "Connection status")}</h2>
              {report.loading ? <Spinner /> : <StateLabel value={value} error={error} source={source} />}
            </div>
            {error ? (
              <Empty note={error} retry={report.reload} />
            ) : !value ? (
              <Busy />
            ) : (
              <>
                <dl className="facts">
                  {morlane?.configured && (
                    <>
                      {admin && (
                        <div>
                          <dt>{l("商户号", "Merchant ID")}</dt>
                          <dd>{morlane.merchantId}</dd>
                        </div>
                      )}
                      <div>
                        <dt>{l("统计范围", "Coverage")}</dt>
                        <dd>
                          {morlane.onlyTopups
                            ? l("仅 0-0 充值", "0-0 top-ups only")
                            : l("全部商户收款", "All customer payments")}
                        </dd>
                      </div>
                      {admin && morlane.expiresAt && (
                        <div>
                          <dt>{l("密钥到期时间", "Key expiry")}</dt>
                          <dd>{dateLabel(morlane.expiresAt, intlLocale)}</dd>
                        </div>
                      )}
                      <div>
                        <dt>{l("上次全量同步", "Last full sync")}</dt>
                        <dd>{dateLabel(morlane.lastFullSyncAt, intlLocale)}</dd>
                      </div>
                    </>
                  )}
                  {admin && hanfu?.pid && (
                    <div>
                      <dt>{l("商户号", "Merchant ID")}</dt>
                      <dd>{hanfu.pid}</dd>
                    </div>
                  )}
                  {value.scheduler && (
                    <div>
                      <dt>{l("定时同步", "Scheduled sync")}</dt>
                      <dd>{value.scheduler.enabled ? l("已开启", "Enabled") : l("已关闭", "Off")}</dd>
                    </div>
                  )}
                  {value.updated !== undefined && (
                    <div>
                      <dt>
                        {source.kind === "manual"
                          ? l("最近收款", "Last payment")
                          : source.kind === "analytics"
                            ? l("最近事件", "Last event")
                            : l("最近数据", "Last update")}
                      </dt>
                      <dd>{dateLabel(value.updated, intlLocale)}</dd>
                    </div>
                  )}
                  {value.values.map(([key, n]) => (
                    <div key={key}>
                      <dt>{tx(key)}</dt>
                      <dd>{typeof n === "number" ? n.toLocaleString(intlLocale) : n}</dd>
                    </div>
                  ))}
                </dl>
                {morlane && !morlane.configured && (
                  <p className="explain">
                    {admin
                      ? l(
                          "在 Morlane 建立仅读取支付的 live 密钥，测试并保存后，实收将计入总收入。",
                          "Create a live Morlane key with only payments:read. Test and save to include receipts in revenue.",
                        )
                      : l("请管理员配置 Morlane。", "Ask an admin to connect Morlane.")}
                  </p>
                )}
                {hanfu && !hanfu.configured && (
                  <p className="explain">
                    {admin
                      ? l(
                          "填写商户号，选择 V2 RSA 或 V1 MD5。保存并同步后，汉付实收金额将计入总收入。",
                          "Enter your merchant ID and choose V2 RSA or V1 MD5. Save and sync to include HanfuPay in total revenue.",
                        )
                      : l("请管理员配置汉付 Pay。", "Ask an admin to configure HanfuPay.")}
                  </p>
                )}
                <ErrorLine text={value.scheduler?.lastError || value.warning || undefined} />
                {source.kind === "analytics" && !admin && (
                  <p className="explain">
                    {l("仅管理员可查看分析详情。", "Analytics details are available to admins.")}
                  </p>
                )}
              </>
            )}
          </section>
          <section className="card pad">
            <h2>{l("来源信息", "Source details")}</h2>
            <dl className="facts">
              <div>
                <dt>{l("来源 ID", "Source ID")}</dt>
                <dd>
                  <code>{source.id}</code>
                </dd>
              </div>
              <div>
                <dt>{l("端点", "Endpoint")}</dt>
                <dd>{source.endpoint}</dd>
              </div>
              <div>
                <dt>{l("授权方式", "Authorization")}</dt>
                <dd>
                  {source.kind !== "hanfupay"
                    ? te("auth", source.auth)
                    : !hanfu?.authMode
                      ? "V2 RSA / V1 MD5"
                      : hanfu.authMode === "rsa"
                        ? "V2 · RSA"
                        : "V1 · MD5"}
                </dd>
              </div>
              <div>
                <dt>{l("刷新间隔", "Refresh")}</dt>
                <dd>{interval(source.refreshIntervalMs, locale === "zh")}</dd>
              </div>
              <div>
                <dt>{l("所属团队", "Team")}</dt>
                <dd>{tx(source.owner)}</dd>
              </div>
            </dl>
          </section>
        </div>
      )}
      {admin && morlane && editing && (
        <MorlaneSettings status={morlane} close={() => setEditing(false)} reload={report.reload} />
      )}
      {admin && hanfu && editing && (
        <HanfuPaySettings status={hanfu} close={() => setEditing(false)} reload={report.reload} />
      )}
      {sync && confirm && (
        <Confirm
          title={l("立即同步数据？", "Sync data now?")}
          confirm={l("开始同步", "Sync now")}
          close={() => setConfirm(false)}
          action={async () => {
            const result = await sync();
            if (!result.ok) throw new Error(l("同步失败", "Sync failed"));
            report.reload();
            refresh();
            notify(l("已完成同步", "Sync completed"));
          }}
        >
          {l(
            "将从上游重新拉取数据并更新工作区，可能需要一些时间。",
            "This will fetch current data from the provider and update the workspace. It may take a moment.",
          )}
        </Confirm>
      )}
    </>
  );
}
