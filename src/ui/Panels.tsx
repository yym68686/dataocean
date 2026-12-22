import {
  Activity,
  ArrowUpRight,
  ChartNoAxesCombined,
  CircleDollarSign,
  ReceiptText,
  ShoppingBag,
  UsersRound,
} from "lucide-react";
import type { ChartSpec, Dashboard } from "../domain/types";
import { usePanelQuery } from "../hooks/usePanelQuery";
import { useDisplayCurrency } from "../lib/displayCurrency";
import { dateLabel, formatMetricValue } from "../lib/format";
import { useI18n } from "../lib/i18n";
import { useWorkspace } from "../lib/workspace";
import { Caution, Spinner } from "./common";
import { PanelInfo } from "./PanelTools";
import { Trends } from "./Trends";
import { Records } from "./Records";
import "../styles/panels.css";

type Props = { panel: ChartSpec; board?: Dashboard };

export function isSummary(panel: ChartSpec) {
  return panel.renderer === "kpi" || panel.renderer === "status-card";
}

export function Panel({ panel, board }: Props) {
  if (isSummary(panel))
    return (
      <div className="card solo">
        <Summary panel={panel} board={board} />
      </div>
    );
  if (panel.renderer === "lightweight-timeseries") return <Trends panel={panel} board={board} />;
  return <Records panel={panel} board={board} />;
}

export function Summaries({ board, panels }: { board: Dashboard; panels: ChartSpec[] }) {
  if (!panels.length) return null;
  const leader = panels.find((p) => /total_(revenue|profit|users)$/.test(p.query.metric)) ?? panels[0];
  const others = panels.filter((p) => p !== leader);
  return (
    <div className={others.length ? "totals" : "solo"}>
      <Summary feature panel={leader} board={board} />
      {others.length > 0 && (
        <div className="card figures" data-count={Math.min(others.length, 3)}>
          {others.map((panel) => (
            <Summary key={panel.id} board={board} panel={panel} />
          ))}
        </div>
      )}
    </div>
  );
}

function Summary({ panel, board, feature }: Props & { feature?: boolean }) {
  const { revision } = useWorkspace();
  const { result, error, retry } = usePanelQuery(panel, revision);
  const { l, tx, intlLocale } = useI18n();
  const { currencyFormatOptions } = useDisplayCurrency();
  const meta = result?.meta;
  const value = result?.rows.at(-1)?.value;
  const key = panel.query.metric;
  const amount =
    key.includes("revenue") || key.includes("profit") || key.includes("balance") || key.includes("spend");
  const persons = /customer|users|subscriptions/.test(key);
  const Icon = amount
    ? CircleDollarSign
    : persons
      ? UsersRound
      : key.includes("order")
        ? ShoppingBag
        : key.includes("transaction")
          ? ReceiptText
          : key.includes("request")
            ? Activity
            : ChartNoAxesCombined;
  const formatted =
    value == null
      ? "—"
      : formatMetricValue(
          Number(value),
          meta?.metric.format,
          meta?.unit ?? meta?.metric.unit,
          intlLocale,
          currencyFormatOptions,
        );
  return (
    <article className={feature ? "figure feature" : "figure"}>
      <div className="figure-title">
        {!feature && (
          <span className={amount ? "tint" : persons ? "tint sky" : "tint gold"}>
            <Icon />
          </span>
        )}
        <h2>{tx(panel.title)}</h2>
        <PanelInfo panel={panel} board={board} result={result} error={error} />
      </div>
      <div className={`value amount${formatted.length > 12 ? " smaller" : ""}`}>
        {!result && !error ? <Spinner /> : formatted}
      </div>
      <div className="figure-note">
        {error ? (
          <button onClick={retry} title={error} className="retry">
            {result ? l("数据已过期，重试", "Stale · Retry") : l("查询失败，重试", "Failed · Retry")}
            <ArrowUpRight />
          </button>
        ) : (
          <>
            <Caution messages={meta?.warnings} />
            {meta && (feature || !meta.warnings?.length) && (
              <span title={dateLabel(meta.generatedAt, intlLocale)}>
                {value == null
                  ? l("暂无记录", "No records")
                  : l("更新于 ", "Updated ") +
                    new Date(meta.generatedAt).toLocaleTimeString(intlLocale, {
                      hourCycle: "h23",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
              </span>
            )}
          </>
        )}
      </div>
    </article>
  );
}
