import { useState } from "react";
import { ArrowUpRight, FileChartColumn, Info, RefreshCw, UsersRound } from "lucide-react";
import { apiClient } from "../api/client";
import type { AcquisitionSummaryResponse, AnalyticsProjectSummary } from "../domain/types";
import { dateLabel, formatMetricValue } from "../lib/format";
import { useI18n } from "../lib/i18n";
import { plotColors } from "../lib/panels";
import { href, useResource, useWorkspace } from "../lib/workspace";
import { Busy, Empty, Heading, IconButton, Modal, Select } from "../ui/common";
import { Plot } from "../ui/Plot";
import "../styles/workspace.css";
import "../styles/panels.css";

export default function AcquisitionPage() {
  const { l } = useI18n();
  const { route } = useWorkspace();
  const status = useResource(apiClient.getAnalyticsStatus);
  const projects = status.value?.projects ?? [];
  const requestedId = route.parts[0];
  const [days, pickDays] = useState(30);
  const [details, setDetails] = useState(false);
  // The summary endpoint resolves its own default project. Do not block
  // its chart on the separate lifetime event count and key metadata.
  const query = useResource(
    () => {
      const to = new Date();
      const from = new Date(to.getTime() - days * 86400000);
      return apiClient.getAcquisitionSummary({
        projectId: requestedId,
        from: from.toISOString(),
        to: to.toISOString(),
        limit: 30,
      });
    },
    JSON.stringify([requestedId, days]),
  );
  const projectId = query.value?.project.id ?? requestedId ?? status.value?.defaultProjectId;
  const project = projects.find((p) => p.id === projectId);
  const refreshing = query.loading || status.loading;
  return (
    <>
      <Heading
        title={l("获客分析", "Acquisition")}
        detail={
          project ? (
            <>
              <button className="inline link" onClick={() => setDetails(true)}>
                {project.name} <Info />
              </button>
              · {project.eventCount} {l("条历史事件", "lifetime events")}
            </>
          ) : status.error ? (
            <button className="link" onClick={status.reload}>
              {l("项目信息暂不可用，重试", "Project details unavailable. Retry")}
            </button>
          ) : (
            query.value?.project.name
          )
        }
        actions={
          <>
            {(projects.length > 1 || (!project && projects.length > 0)) && (
              <Select
                value={project?.id ?? ""}
                label={l("项目", "Project")}
                change={(id) => {
                  location.hash = href("acquisition", id);
                }}
                items={[
                  ...(!project ? [{ value: "", label: l("选择项目", "Choose project") }] : []),
                  ...projects.map((p) => ({ value: p.id, label: p.name })),
                ]}
              />
            )}
            <div className="switch">
              {[7, 30, 90].map((n) => (
                <button key={n} aria-pressed={days === n} onClick={() => pickDays(n)}>
                  {n}
                  {l(" 天", "D")}
                </button>
              ))}
            </div>
            <IconButton
              className="outline"
              label={l("刷新数据", "Refresh data")}
              disabled={refreshing}
              onClick={() => {
                status.reload();
                query.reload();
              }}
            >
              <RefreshCw className={refreshing ? "spin" : ""} />
            </IconButton>
          </>
        }
      />
      {query.value ? (
        <Report data={query.value} />
      ) : status.value && projects.length === 0 ? (
        <Empty icon={FileChartColumn} title={l("尚无分析项目", "No analytics projects")} />
      ) : query.error ? (
        <Empty note={query.error} retry={query.reload} />
      ) : (
        <Busy />
      )}
      {details && project && <ProjectDetails project={project} close={() => setDetails(false)} />}
    </>
  );
}

function ProjectDetails({ project, close }: { project: AnalyticsProjectSummary; close: () => void }) {
  const { l, intlLocale } = useI18n();
  return (
    <Modal title={project.name} close={close}>
      <dl className="facts">
        <div>
          <dt>{l("项目 ID", "Project ID")}</dt>
          <dd>
            <code>{project.id}</code>
          </dd>
        </div>
        <div>
          <dt>{l("最近事件", "Last event")}</dt>
          <dd>{dateLabel(project.lastEventAt, intlLocale)}</dd>
        </div>
        <div>
          <dt>{l("创建时间", "Created")}</dt>
          <dd>{dateLabel(project.createdAt, intlLocale)}</dd>
        </div>
        {project.keys.map((k) => (
          <div key={k.prefix}>
            <dt>{k.scope === "public" ? l("公开密钥", "Public key") : l("服务端密钥", "Server key")}</dt>
            <dd>
              <code>{k.prefix}••••</code>
              <br />
              <small>
                {l("上次使用", "Last used")} · {dateLabel(k.lastUsedAt, intlLocale)}
              </small>
            </dd>
          </div>
        ))}
      </dl>
    </Modal>
  );
}

function Report({ data }: { data: AcquisitionSummaryResponse }) {
  const { l, intlLocale } = useI18n();
  const [metric, setMetric] = useState("");
  const { kpis, sources, series, recentEvents } = data;
  const labels = [
    { key: "landingViews", label: l("落地页浏览", "Landing views") },
    { key: "signupStarted", label: l("开始注册", "Signup starts") },
    { key: "signups", label: l("注册成功", "Signups") },
  ] as const;
  const lines = labels.map(({ key, label }, i) => ({
    name: label,
    key,
    color: plotColors[i],
    points: series.map((row) => ({ time: new Date(row.ts).getTime() / 1000, value: row[key] })),
  }));
  const num = (value: number) => value.toLocaleString(intlLocale);
  const percent = (v: number | null) => (v == null ? "—" : formatMetricValue(v, "percent", undefined, intlLocale));
  const chartTitle = l("每日转化趋势", "Daily conversion activity");
  return (
    <div className="stack">
      <div className="card stat-strip">
        <div>
          <span className="tint">
            <UsersRound />
          </span>
          <div>
            <small>{l("访客人数", "Visitors")}</small>
            <strong className="number">{num(kpis.visitors)}</strong>
          </div>
        </div>
        <div>
          <span className="tint sky">
            <FileChartColumn />
          </span>
          <div>
            <small>{l("会话数", "Sessions")}</small>
            <strong className="number">{num(kpis.sessions)}</strong>
          </div>
        </div>
        <div>
          <span className="tint gold">
            <ArrowUpRight />
          </span>
          <div>
            <small>{l("注册转化率", "Signup conversion")}</small>
            <strong className="number">{percent(kpis.conversionRate)}</strong>
          </div>
        </div>
      </div>
      <div className="plot-row">
        <section className="card pad activity">
          <h2>{chartTitle}</h2>
          <div className="plot-legend">
            {lines.map((item) => (
              <button
                key={item.key}
                aria-pressed={!metric || metric === item.key}
                onClick={() => setMetric(metric === item.key ? "" : item.key)}
              >
                <i className="swatch" style={{ background: item.color }} />
                {item.name}
              </button>
            ))}
          </div>
          <Plot title={chartTitle} series={lines.filter((item) => !metric || item.key === metric)} format={num} />
        </section>
        <section className="card pad funnel">
          <h2>{l("注册漏斗", "Signup funnel")}</h2>
          {labels.map(({ key, label }, i) => (
            <div key={key}>
              <div className="between">
                <span>{label}</span>
                <strong className="number">{num(kpis[key])}</strong>
              </div>
              <div className="meter">
                <div
                  style={{
                    background: plotColors[i],
                    width: (kpis[key] / Math.max(...labels.map((item) => kpis[item.key]), 1)) * 100 + "%",
                  }}
                />
              </div>
            </div>
          ))}
          <p className="small">
            {l("转化率按注册成功数除以落地页浏览量计算。", "Conversion is signups divided by landing views.")}
          </p>
        </section>
      </div>
      <section className="card">
        <header className="panel-head">
          <h2>{l("来源表现", "Sources")}</h2>
          <small>
            {l("注册按首次触达归因 · 最多 30 个来源", "First-touch signup attribution · Up to 30 sources")}
          </small>
        </header>
        {!sources.length ? (
          <Empty />
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>{l("来源", "Source")}</th>
                  {labels.map((item) => (
                    <th key={item.key} className="num">
                      {item.label}
                    </th>
                  ))}
                  <th className="num">{l("转化率", "Conversion")}</th>
                </tr>
              </thead>
              <tbody>
                {sources.map((row) => (
                  <tr key={row.source}>
                    <td>
                      <strong>{row.source}</strong>
                    </td>
                    {labels.map(({ key }) => (
                      <td className="num" key={key}>
                        {num(row[key])}
                      </td>
                    ))}
                    <td className="num">{percent(row.conversionRate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section className="card">
        <header className="panel-head">
          <h2>{l("最近事件", "Recent events")}</h2>
          <small>
            {l(
              "按接收时间显示最近 20 条，不受时间筛选影响",
              "Last 20 received, independent of the selected period",
            )}
          </small>
        </header>
        {!recentEvents.length ? (
          <Empty />
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>{l("事件", "Event")}</th>
                  <th>{l("来源", "Source")}</th>
                  <th>{l("路径", "Path")}</th>
                  <th>{l("用户 / 访客", "User / Visitor")}</th>
                  <th>{l("发生时间", "Occurred")}</th>
                </tr>
              </thead>
              <tbody>
                {recentEvents.map((event) => (
                  <tr key={event.eventId}>
                    <td>
                      <span className="badge">{event.name}</span>
                    </td>
                    <td>{event.source}</td>
                    <td>
                      <span className="record-text">{event.path ?? "—"}</span>
                    </td>
                    <td>
                      <code>{event.userId ?? event.anonymousId ?? "—"}</code>
                    </td>
                    <td>{dateLabel(event.occurredAt ?? event.receivedAt, intlLocale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
