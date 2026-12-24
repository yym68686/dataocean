import { apiClient, type HanfuPayStatus, type MorlaneStatus } from "../api/client";
import { rawCurrency } from "./format";
import type { DataSource } from "../domain/types";

export type Report = {
  hanfuPay?: HanfuPayStatus;
  morlane?: MorlaneStatus;
  configured?: boolean;
  scheduler?: { enabled: boolean; lastError: string | null };
  warning?: string | null;
  updated?: string | null;
  values: [string, string | number][];
};

export async function sourceReport(source: DataSource, admin: boolean): Promise<Report> {
  switch (source.kind) {
    case "aggregate": {
      const currency = await apiClient.getCurrencySettings();
      return {
        values: [
          ["Reporting currency", currency.reportingCurrency],
          ["Display currencies", currency.supportedDisplayCurrencies.join(" · ")],
        ],
      };
    }
    case "analytics": {
      if (!admin) return { values: [] };
      const status = await apiClient.getAnalyticsStatus();
      const project =
        status.projects.find((p) => p.id === source.id) ??
        status.projects.find((p) => p.id === status.defaultProjectId);
      return {
        configured: !!project,
        updated: project?.lastEventAt,
        values: project
          ? [
              ["Project", project.name],
              ["Events", project.eventCount],
            ]
          : [],
      };
    }
    case "morlane": {
      const info = await apiClient.getMorlaneStatus();
      return {
        morlane: info,
        configured: info.configured,
        updated: info.lastSyncAt,
        scheduler: info.configured ? info.scheduler : undefined,
        warning: info.keyStorage === "unavailable" ? "Morlane key storage unavailable" : info.warnings[0],
        values: info.configured
          ? [
              ["Morlane payments", info.payments],
              ["Paid Orders", info.paidOrders],
              ["Revenue after refunds", rawCurrency(info.totalUsd, "USD", "en-US", true)],
              ["Processing Fees", rawCurrency(info.feesUsd, "USD", "en-US", true)],
              ["Refunded Amount", rawCurrency(info.refundedUsd, "USD", "en-US", true)],
            ]
          : [],
      };
    }
    case "hanfupay": {
      const info = await apiClient.getHanfuPayStatus();
      return {
        hanfuPay: info,
        configured: info.configured,
        updated: info.lastSyncAt,
        scheduler: info.configured ? info.scheduler : undefined,
        warning:
          info.keyStorage === "unavailable"
            ? "HanfuPay key storage unavailable"
            : info.historyPending
              ? "HanfuPay history is still loading"
              : null,
        values: info.configured
          ? [
              ["Paid Orders", info.paidOrders],
              ["Net Revenue", rawCurrency(info.netCny, "CNY", "en-US")],
            ]
          : [],
      };
    }
    case "zhupay":
    case "yizhifu": {
      const info = await (source.kind === "zhupay" ? apiClient.getZhupayStatus() : apiClient.getYizhifuStatus());
      return {
        configured: info.configured,
        updated: info.lastSnapshotAt,
        scheduler: info.scheduler,
        values: [["Orders", info.orderCount]],
      };
    }
    case "creem": {
      const info = await apiClient.getCreemStatus();
      return {
        configured: info.configured,
        updated: info.lastSnapshotAt,
        scheduler: info.scheduler,
        values: [
          ["Transactions", info.transactionCount],
          ["Customers", info.customerCount],
          ["Subscriptions", info.subscriptionCount],
          ["Currency", info.currency],
        ],
      };
    }
    case "nl2pcb": {
      const info = await apiClient.getNl2PcbStatus();
      return {
        configured: info.configured,
        updated: info.lastSnapshotAt,
        scheduler: info.scheduler,
        values: [
          ["Users", info.userCount],
          ["Jobs", info.jobCount],
          ["Feedback", info.feedbackCount],
        ],
      };
    }
    case "sub2api": {
      const info = await apiClient.getSub2ApiStatus();
      return {
        configured: info.configured,
        updated: info.lastFetchedAt,
        warning: info.lastError,
        values: [
          ["Channel", info.channels.join(", ")],
          ["Profit Rate", (info.profitRate * 100).toFixed(2) + "%"],
          ["Requests", info.requestCount ?? "—"],
        ],
      };
    }
    case "manual": {
      const info = await apiClient.getManualRevenueStatus();
      return {
        configured: true,
        updated: info.lastReceivedAt,
        warning: info.warnings?.join(" "),
        values: [
          ["Manual Entries", info.entryCount],
          ["Reporting currency", info.reportingCurrency],
        ],
      };
    }
    default:
      return { values: [] };
  }
}

export const syncActions: Partial<Record<DataSource["kind"], () => Promise<{ ok: boolean }>>> = {
  hanfupay: apiClient.syncHanfuPay,
  morlane: apiClient.syncMorlane,
  zhupay: apiClient.syncZhupay,
  yizhifu: apiClient.syncYizhifu,
  sub2api: apiClient.syncSub2Api,
  creem: apiClient.syncCreem,
  nl2pcb: apiClient.syncNl2Pcb,
};
