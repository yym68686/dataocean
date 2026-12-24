import type {
  AcquisitionSummaryResponse,
  AnalyticsStatusResponse,
  AppData,
  AuthUser,
  ChartSpec,
  AlertRule,
  Dashboard,
  ManualRevenueEntry,
  QueryResult,
} from "../domain/types";

const TOKEN_STORAGE_KEY = "dataocean-session-token";
export type HanfuPayAuthMode = "rsa" | "md5" | "md5-query";
export type HanfuPaySettings = {
  pid: string;
  syncEnabled: boolean;
  revision?: string;
} & (
  | { authMode: "rsa"; merchantPrivateKey: string; platformPublicKey: string }
  | { authMode: "md5" | "md5-query"; merchantKey: string }
);

export type HanfuPayStatus = {
  configured: boolean;
  authMode: HanfuPayAuthMode | null;
  keyStorage?: "ready" | "uninitialized" | "unavailable";
  pid?: string;
  revision?: string;
  scheduler: { enabled: boolean; running: boolean; lastError: string | null };
  lastSyncAt: string | null;
  lastFullSyncAt: string | null;
  historyPending: boolean;
  paidOrders: number;
  netCny: number;
};

export type MorlaneSettings = {
  apiKey: string;
  revision?: string;
  syncEnabled: boolean;
  onlyTopups: boolean;
};
export type MorlaneCheck = { merchantId: string; expiresAt: string | null; firstPageCount: number };
export type MorlaneStatus = {
  configured: boolean;
  keyStorage?: HanfuPayStatus["keyStorage"];
  revision?: string;
  merchantId?: string;
  expiresAt?: string | null;
  scheduler: HanfuPayStatus["scheduler"];
  onlyTopups: boolean;
  historyPending: boolean;
  lastSyncAt: string | null;
  lastFullSyncAt: string | null;
  paidOrders: number;
  payments: number;
  totalUsd: number;
  feesUsd: number;
  refundedUsd: number;
  warnings: string[];
};

type PaymentSync = { ok: boolean; syncedOrders: number; moreHistory: boolean };
let analyticsStatusRequest: Promise<AnalyticsStatusResponse> | undefined;

export type AuthResponse = {
  user: AuthUser;
  token: string;
  expiresAt: string;
  apiKey?: string;
};

export function getStoredToken() {
  return window.localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function setStoredToken(token: string) {
  analyticsStatusRequest = undefined;
  window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
}

export function clearStoredToken() {
  analyticsStatusRequest = undefined;
  window.localStorage.removeItem(TOKEN_STORAGE_KEY);
}

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = path === "/api/auth/login" || path === "/api/auth/register" ? null : getStoredToken();
  const headers = new Headers(options.headers);

  if (!headers.has("Content-Type") && options.body) {
    headers.set("Content-Type", "application/json");
  }
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  const query = !options.method || path === "/api/query/panel" || path === "/api/auth/login";
  const signal =
    options.signal ?? (query && typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(30000) : undefined);
  const response = await fetch(path, { ...options, headers, signal }).catch((error) => {
    if (error instanceof Error && error.name === "TimeoutError") throw new ApiError(504, "Request timed out");
    throw error;
  });

  if (!response.ok) {
    let message = `Request failed with ${response.status}`;
    try {
      const payload = await response.json();
      message = payload.error?.message ?? message;
    } catch {
      message = response.statusText || message;
    }
    if (
      response.status === 401 &&
      token &&
      getStoredToken() === token &&
      (path === "/api/auth/me" || message === "Invalid or expired credentials")
    ) {
      clearStoredToken();
      window.dispatchEvent(new Event("dataocean:expired"));
    }
    throw new ApiError(response.status, message);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return response.json() as Promise<T>;
}

export const apiClient = {
  async register(input: { email: string; password: string; name?: string }) {
    return request<AuthResponse>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  async login(input: { email: string; password: string }) {
    return request<AuthResponse>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  async logout() {
    return request<void>("/api/auth/logout", { method: "POST" });
  },

  async me() {
    return request<{ user: AuthUser; authType: string }>("/api/auth/me");
  },

  async rotateApiKey() {
    return request<{ user: AuthUser; apiKey: string }>("/api/auth/api-key/rotate", {
      method: "POST",
    });
  },

  async listAdminUsers() {
    return request<{ users: AuthUser[] }>("/api/admin/users");
  },

  async deleteAdminUser(userId: string) {
    return request<{ user: AuthUser }>(`/api/admin/users/${encodeURIComponent(userId)}`, {
      method: "DELETE",
    });
  },

  async getState() {
    return request<AppData>("/api/state");
  },

  async getCurrencySettings() {
    return request<{
      reportingCurrency: string;
      supportedDisplayCurrencies: string[];
      defaultDisplayCurrency: string;
      rates: Record<string, Record<string, number>>;
    }>("/api/currency");
  },

  getAnalyticsStatus() {
    // Sources and the acquisition report can mount in quick succession.
    // Share only the outstanding read, never the completed response.
    if (!analyticsStatusRequest) {
      const work = request<AnalyticsStatusResponse>("/api/analytics/status").finally(() => {
        if (analyticsStatusRequest === work) analyticsStatusRequest = undefined;
      });
      analyticsStatusRequest = work;
    }
    return analyticsStatusRequest;
  },

  async getAcquisitionSummary(input: { projectId?: string; from?: string; to?: string; limit?: number } = {}) {
    const params = new URLSearchParams();
    if (input.projectId) {
      params.set("projectId", input.projectId);
    }
    if (input.from) {
      params.set("from", input.from);
    }
    if (input.to) {
      params.set("to", input.to);
    }
    if (input.limit) {
      params.set("limit", String(input.limit));
    }
    const suffix = params.toString() ? `?${params.toString()}` : "";
    return request<AcquisitionSummaryResponse>(`/api/analytics/acquisition${suffix}`);
  },

  async executePanel(panel: ChartSpec, options?: { moneyPrecision: "full" }) {
    return request<QueryResult>("/api/query/panel", {
      method: "POST",
      body: JSON.stringify(options ? { ...panel, query: { ...panel.query, ...options } } : panel),
    });
  },

  savePanel(dashboardId: string, panel: Omit<ChartSpec, "id">, id?: string) {
    const url = `/api/dashboards/${encodeURIComponent(dashboardId)}/panels`;
    return request<ChartSpec>(id ? `${url}/${encodeURIComponent(id)}` : url, {
      method: id ? "PATCH" : "POST",
      body: JSON.stringify(panel),
    });
  },

  removePanel(dashboardId: string, id: string) {
    return request<{ id: string }>(
      `/api/dashboards/${encodeURIComponent(dashboardId)}/panels/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    );
  },

  createDashboard(input: Omit<Dashboard, "id">) {
    return request<Dashboard>("/api/dashboards", { method: "POST", body: JSON.stringify(input) });
  },

  removeDashboard(id: string) {
    return request<{ id: string }>(`/api/dashboards/${encodeURIComponent(id)}`, { method: "DELETE" });
  },

  saveAlert(input: Partial<AlertRule>, id?: string) {
    return request<AlertRule>(id ? `/api/alerts/${encodeURIComponent(id)}` : "/api/alerts", {
      method: id ? "PATCH" : "POST",
      body: JSON.stringify(input),
    });
  },

  deleteAlert(id: string) {
    return request<{ id: string }>(`/api/alerts/${encodeURIComponent(id)}`, { method: "DELETE" });
  },

  health() {
    return request<{ ok: boolean }>("/api/health");
  },

  syncYizhifu() {
    return request<{ ok: boolean; syncedOrders: number }>("/api/connectors/yizhifu/sync", { method: "POST" });
  },

  getMorlaneStatus() {
    return request<MorlaneStatus>("/api/connectors/morlane/status", { cache: "no-store" });
  },

  testMorlane(input: MorlaneSettings) {
    return request<MorlaneCheck>("/api/connectors/morlane/test", {
      method: "POST",
      body: JSON.stringify(input),
      redirect: "error",
    });
  },

  saveMorlane(input: MorlaneSettings & { merchantId: string }) {
    return request<PaymentSync>("/api/connectors/morlane/settings", {
      method: "PUT",
      body: JSON.stringify(input),
      redirect: "error",
    });
  },

  syncMorlane() {
    return request<PaymentSync>("/api/connectors/morlane/sync", { method: "POST" });
  },

  getHanfuPayStatus() {
    return request<HanfuPayStatus>("/api/connectors/hanfupay/status", { cache: "no-store" });
  },

  testHanfuPay(input: HanfuPaySettings) {
    return request<{ ok: boolean; firstPageCount: number }>("/api/connectors/hanfupay/test", {
      method: "POST",
      body: JSON.stringify(input),
      redirect: "error",
    });
  },

  saveHanfuPay(input: HanfuPaySettings) {
    return request<PaymentSync>("/api/connectors/hanfupay/settings", {
      method: "PUT",
      body: JSON.stringify(input),
      redirect: "error",
    });
  },

  syncHanfuPay() {
    return request<PaymentSync>("/api/connectors/hanfupay/sync", { method: "POST" });
  },

  async getZhupayStatus() {
    return request<{
      configured: boolean;
      pidConfigured: boolean;
      merchantPrivateKeyConfigured: boolean;
      platformPublicKeyConfigured: boolean;
      orderCount: number;
      scheduler?: { enabled: boolean; lastError: string | null };
      lastSnapshotAt?: string | null;
      lastOrderAt?: string | null;
    }>("/api/connectors/zhupay/status");
  },

  async getYizhifuStatus() {
    return request<{
      configured: boolean;
      pidConfigured: boolean;
      merchantPrivateKeyConfigured: boolean;
      platformPublicKeyConfigured: boolean;
      orderCount: number;
      scheduler?: { enabled: boolean; lastError: string | null };
      lastSnapshotAt?: string | null;
      lastOrderAt?: string | null;
    }>("/api/connectors/yizhifu/status");
  },

  async getCreemStatus() {
    return request<{
      configured: boolean;
      webhookConfigured: boolean;
      scheduler?: { enabled: boolean; lastError: string | null };
      apiKeyConfigured: boolean;
      mode: string;
      currency: string;
      transactionCount: number;
      customerCount: number;
      subscriptionCount: number;
      lastSnapshotAt?: string | null;
      lastTransactionAt?: string | null;
    }>("/api/connectors/creem/status");
  },

  async getManualRevenueStatus() {
    return request<{
      configured: boolean;
      reportingCurrency: string;
      entryCount: number;
      totalRevenue: number;
      todayRevenue: number;
      warnings: string[];
      lastReceivedAt?: string | null;
    }>("/api/connectors/manual-revenue/status");
  },

  async getSub2ApiStatus() {
    return request<{
      configured: boolean;
      baseUrl: string;
      channels: string[];
      profitRate: number;
      currency: string;
      totalCost?: number;
      totalProfit?: number;
      todayCost?: number;
      todayProfit?: number;
      requestCount?: number;
      channelCount?: number;
      lastFetchedAt?: string | null;
      lastError?: string | null;
    }>("/api/connectors/sub2api/status");
  },

  async getNl2PcbStatus() {
    return request<{
      configured: boolean;
      baseUrl: string;
      syncLimit: number;
      scheduler?: { enabled: boolean; lastError: string | null };
      userCount: number;
      activeUserCount: number;
      disabledUserCount: number;
      jobCount: number;
      todayJobCount: number;
      feedbackCount: number;
      lastSnapshotAt?: string | null;
      lastUserAt?: string | null;
      lastJobAt?: string | null;
      lastFeedbackAt?: string | null;
    }>("/api/connectors/nl2pcb/status");
  },

  async listManualRevenueEntries(input: { limit?: number } = {}) {
    const params = new URLSearchParams();
    if (input.limit) {
      params.set("limit", String(input.limit));
    }
    const suffix = params.toString() ? `?${params.toString()}` : "";
    return request<{ entries: ManualRevenueEntry[] }>(`/api/connectors/manual-revenue/entries${suffix}`);
  },

  async createManualRevenueEntry(input: {
    channel: string;
    amount: number;
    currency: string;
    note?: string;
    receivedAt?: string;
  }) {
    return request<{ entry: ManualRevenueEntry }>("/api/connectors/manual-revenue/entries", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  async updateManualRevenueEntry(
    id: string,
    input: Partial<{
      channel: string;
      amount: number;
      currency: string;
      note: string;
      receivedAt: string;
    }>,
  ) {
    return request<{ entry: ManualRevenueEntry }>(
      `/api/connectors/manual-revenue/entries/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        body: JSON.stringify(input),
      },
    );
  },

  async deleteManualRevenueEntry(id: string) {
    return request<{ entry: { id: string } }>(`/api/connectors/manual-revenue/entries/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },

  async syncZhupay(input: { maxPages?: number; limit?: number } = {}) {
    return request<{ ok: boolean; syncedOrders: number; merchantInfo: unknown }>("/api/connectors/zhupay/sync", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  async syncCreem(input: { maxPages?: number; pageSize?: number } = {}) {
    return request<{
      ok: boolean;
      syncedTransactions: number;
      syncedCustomers: number;
      syncedSubscriptions: number;
    }>("/api/connectors/creem/sync", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  async syncSub2Api() {
    return request<{
      ok: boolean;
      summary: unknown;
    }>("/api/connectors/sub2api/sync", {
      method: "POST",
    });
  },

  async syncNl2Pcb(input: { limit?: number } = {}) {
    return request<{
      ok: boolean;
      syncedUsers: number;
      syncedJobs: number;
      syncedFeedback: number;
    }>("/api/connectors/nl2pcb/sync", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
};
