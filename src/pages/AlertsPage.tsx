import { useState } from "react";
import { Bell, Check, CircleAlert, Pencil, Play, Plus, Trash2 } from "lucide-react";
import { apiClient } from "../api/client";
import type { AlertRule, QueryResult } from "../domain/types";
import { dateLabel, formatMetricValue } from "../lib/format";
import { useI18n } from "../lib/i18n";
import { panelFor, rendererFor } from "../lib/panels";
import { href, useTask, useWorkspace } from "../lib/workspace";
import { Caution, Confirm, Empty, ErrorLine, Heading, IconButton, Modal, Save, Spinner } from "../ui/common";
import "../styles/workspace.css";

const operators = [">", ">=", "<", "<=", "="];
function parseCondition(condition?: string) {
  const match = condition?.trim().match(/^(>=|<=|>|<|=)\s*(-?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)$/i);
  if (!match || !Number.isFinite(Number(match[2]))) return;
  return { operator: match[1], threshold: Number(match[2]) };
}

export default function AlertsPage() {
  const { data, admin } = useWorkspace();
  const { l } = useI18n();
  const [filter, choose] = useState("");
  const [edit, show] = useState<AlertRule | "new">();
  const rules = data.alerts.filter((rule) => !filter || rule.status === filter);
  return (
    <>
      <Heading
        title={l("告警规则", "Alert rules")}
        detail={l(
          "按需检查已启用的规则。结果只在此处显示，系统不会自动发送通知。",
          "Run enabled checks on demand. Results appear here and no notifications are sent.",
        )}
        actions={
          admin && (
            <button className="btn primary" onClick={() => show("new")}>
              <Plus />
              {l("新建规则", "New rule")}
            </button>
          )
        }
      />
      {data.alerts.length > 0 && (
        <div className="filters">
          <div className="switch">
            {[
              ["", l("全部", "All")],
              ["enabled", l("已启用", "Enabled")],
              ["disabled", l("已停用", "Disabled")],
            ].map(([key, label]) => (
              <button key={key} aria-pressed={key === filter} onClick={() => choose(key)}>
                {label}
              </button>
            ))}
          </div>
        </div>
      )}
      {rules.length ? (
        <div className="stack">
          {rules.map((rule) => (
            <Rule
              key={rule.id + rule.metricKey + rule.condition + rule.status}
              rule={rule}
              edit={() => show(rule)}
            />
          ))}
        </div>
      ) : (
        <section className="card vacant">
          <Empty
            icon={Bell}
            title={l("暂无告警规则", "No alert rules yet")}
            note={
              filter
                ? l("试试其他筛选条件。", "Try another filter.")
                : admin
                  ? l(
                      "选择一项数值指标，设置需要关注的阈值。",
                      "Pick a metric and set the threshold you want to check.",
                    )
                  : l("管理员创建规则后，会在这里显示。", "Rules created by an administrator will appear here.")
            }
          />
        </section>
      )}
      {edit && (
        <RuleEditor
          rule={edit === "new" ? undefined : edit}
          close={() => show(undefined)}
          saved={() => {
            show(undefined);
            choose("");
          }}
        />
      )}
    </>
  );
}

function Rule({ rule, edit }: { rule: AlertRule; edit: () => void }) {
  const { l, te, tx, intlLocale } = useI18n();
  const { data, admin, reload, notify } = useWorkspace();
  const task = useTask();
  const [remove, ask] = useState(false);
  const [result, setResult] = useState<{ triggered: boolean; value: string; query: QueryResult }>();
  const metric = data.metrics.find((m) => m.key === rule.metricKey);
  const source = data.dataSources.find((s) => s.id === metric?.dataSourceId);
  const condition = parseCondition(rule.condition);
  const enabled = rule.status === "enabled";
  const check = async () => {
    if (!metric || !condition) return;
    setResult(undefined);
    const query = await apiClient.executePanel(panelFor(metric, data));
    const row = query.rows.at(-1);
    const v = Number(row?.value);
    if (!row || row.value == null || !Number.isFinite(v))
      throw new Error(l("暂无数值可供检查。", "No value is available to check."));
    const { threshold: t, operator } = condition;
    const triggered =
      operator === ">"
        ? v > t
        : operator === "<"
          ? v < t
          : operator === ">="
            ? v >= t
            : operator === "<="
              ? v <= t
              : v === t;
    setResult({
      triggered,
      query,
      value: formatMetricValue(v, metric.format, query.meta.unit ?? metric.unit, intlLocale),
    });
  };
  return (
    <article className="card pad rule">
      <div className="between">
        <div className="stack">
          <div className="tools">
            <h2>{tx(rule.name)}</h2>
            <span
              className={
                rule.severity === "critical" ? "badge red" : rule.severity === "warning" ? "badge gold" : "badge"
              }
            >
              {te("severity", rule.severity)}
            </span>
            <span className={enabled ? "badge green" : "badge"}>{te("status", rule.status)}</span>
          </div>
          <div className="tools">
            {metric ? (
              <a className="link" href={href("metrics", metric.id)}>
                {tx(source?.name)} · {tx(metric.name)}
              </a>
            ) : (
              rule.metricKey
            )}
            <code>
              {rule.condition} {metric?.unit}
            </code>
          </div>
          {rule.lastTriggeredAt && (
            <small>
              {l("上次触发", "Last triggered")} · {dateLabel(rule.lastTriggeredAt, intlLocale)}
            </small>
          )}
        </div>
        <div className="tools">
          {enabled && metric && condition && (
            <button className="btn" disabled={task.busy} onClick={() => void task.run(check)}>
              {task.busy ? <Spinner /> : <Play />}
              {l("检查", "Check")}
            </button>
          )}
          {admin && (
            <>
              <button
                className="btn"
                disabled={task.busy}
                onClick={() =>
                  void task.run(async () => {
                    await apiClient.saveAlert({ status: enabled ? "disabled" : "enabled" }, rule.id);
                    await reload();
                  })
                }
              >
                {enabled ? l("停用", "Disable") : l("启用", "Enable")}
              </button>
              <IconButton label={l("编辑规则", "Edit rule")} disabled={task.busy} onClick={edit}>
                <Pencil />
              </IconButton>
              <IconButton
                label={l("删除规则", "Delete rule")}
                disabled={task.busy}
                className="danger"
                onClick={() => ask(true)}
              >
                <Trash2 />
              </IconButton>
            </>
          )}
        </div>
      </div>
      {enabled && (!condition || !metric) && (
        <p className="small">{l("此条件暂不支持手动检查。", "This condition does not support manual checks.")}</p>
      )}
      <ErrorLine text={task.error} />
      {result && (
        <div className="tools check-result">
          <span className={result.triggered ? "badge red" : "badge green"}>
            {result.triggered ? (
              <>
                <CircleAlert />
                {l("满足条件", "Matched")}
              </>
            ) : (
              <>
                <Check />
                {l("未满足条件", "No match")}
              </>
            )}
          </span>
          <strong>{result.value}</strong>
          <small>{dateLabel(result.query.meta.generatedAt, intlLocale)}</small>
          <Caution messages={result.query.meta.warnings} />
        </div>
      )}
      {remove && (
        <Confirm
          title={l("删除告警规则？", "Delete rule?")}
          close={() => ask(false)}
          action={async () => {
            await apiClient.deleteAlert(rule.id);
            await reload();
            notify(l("已删除规则", "Rule deleted"));
          }}
        >
          {tx(rule.name)} · {rule.condition}
        </Confirm>
      )}
    </article>
  );
}

function RuleEditor({ rule, close, saved }: { rule?: AlertRule; close: () => void; saved: () => void }) {
  const task = useTask();
  const { data, reload, notify } = useWorkspace();
  const { l, tx, te } = useI18n();
  const metrics = data.metrics.filter((m) => rendererFor(m.key) === "kpi");
  const [key, choose] = useState(rule?.metricKey ?? metrics[0]?.key);
  const [unit, setUnit] = useState<string>();
  const metric = metrics.find((m) => m.key === key);
  const condition = parseCondition(rule?.condition);
  const checkUnit = metric?.format === "currency" ? unit || metric.unit : undefined;
  return (
    <Modal title={rule ? l("编辑规则", "Edit rule") : l("新建规则", "New rule")} busy={task.busy} close={close}>
      <form
        className="fields"
        onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          void task.run(async () => {
            const name = String(form.get("name")).trim();
            if (!name || !metric)
              throw new Error(l("请输入规则名称并选择指标", "Enter a name and choose a metric"));
            if (metric.format === "currency") {
              const settings = await apiClient.getCurrencySettings();
              const realUnit = /^(manual|aggregate)_/.test(metric.key) ? settings.reportingCurrency : metric.unit;
              if (realUnit && realUnit !== checkUnit) {
                setUnit(realUnit);
                throw new Error(
                  l("计价币种已更新，请核对阈值。", "The reporting currency changed. Check the threshold."),
                );
              }
            }
            await apiClient.saveAlert(
              {
                name,
                metricKey: metric.key,
                condition: form.get("op") + " " + form.get("threshold"),
                severity: form.get("severity") as AlertRule["severity"],
                status: form.has("enabled") ? "enabled" : "disabled",
              },
              rule?.id,
            );
            await reload();
            saved();
            notify(l("规则已保存", "Rule saved"));
          });
        }}
      >
        <label>
          {l("规则名称", "Name")}
          <input data-autofocus required name="name" maxLength={100} defaultValue={rule?.name} />
        </label>
        <label>
          {l("检查指标", "Metric")}
          <select
            required
            value={key}
            onChange={(e) => {
              choose(e.target.value);
              setUnit(undefined);
            }}
          >
            {metrics.map((m) => (
              <option key={m.id} value={m.key}>
                {tx(data.dataSources.find((s) => s.id === m.dataSourceId)?.name)} · {tx(m.name)}
              </option>
            ))}
          </select>
        </label>
        <div className="pair">
          <label>
            {l("比较方式", "Comparison")}
            <select name="op" defaultValue={condition?.operator}>
              {operators.map((op) => (
                <option key={op}>{op}</option>
              ))}
            </select>
          </label>
          <label>
            {l("阈值", "Threshold")} {checkUnit}
            <input name="threshold" type="number" step="any" defaultValue={condition?.threshold} required />
          </label>
        </div>
        <label>
          {l("严重程度", "Severity")}
          <select name="severity" defaultValue={rule?.severity ?? "warning"}>
            {["info", "warning", "critical"].map((level) => (
              <option key={level} value={level}>
                {te("severity", level)}
              </option>
            ))}
          </select>
        </label>
        <label className="check-field">
          <input type="checkbox" name="enabled" defaultChecked={rule?.status !== "disabled"} />
          {l("启用手动检查", "Enable manual checks")}
        </label>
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
