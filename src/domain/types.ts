export type ThemeMode = "light" | "dark";

export type DataSourceKind =
  | "custom-api"
  | "postgres"
  | "prometheus"
  | "stripe"
  | "analytics"
  | "zhupay"
  | "yizhifu"
  | "hanfupay"
  | "morlane"
  | "creem"
  | "sub2api"
  | "nl2pcb"
  | "manual"
  | "aggregate"
  | "webhook"
  | "csv";

export type DataSourceStatus = "live" | "synced" | "polling" | "error" | "draft" | "waiting";

export type MetricFormat = "currency" | "percent" | "number" | "duration" | "bytes";

export type MetricAggregation = "sum" | "avg" | "count" | "p50" | "p95" | "latest";

export type PanelRenderer =
  | "lightweight-timeseries"
  | "kpi"
  | "table"
  | "status-card"
  | "signal-list";

export type TimeRange = "1h" | "1d" | "1w" | "1m" | "all";

export interface DataSource {
  id: string;
  name: string;
  kind: DataSourceKind;
  status: DataSourceStatus;
  description: string;
  endpoint: string;
  auth: "none" | "api-key" | "bearer" | "basic" | "oauth" | "rsa" | "server-key";
  refreshIntervalMs: number;
  lastSyncAt: string;
  owner: string;
  fields: DataField[];
}

export interface DataField {
  key: string;
  label: string;
  type: "string" | "number" | "time" | "boolean";
  sample?: string | number | boolean;
}

export interface MetricDefinition {
  id: string;
  key: string;
  name: string;
  description: string;
  dataSourceId: string;
  field: string;
  timeField: string;
  aggregation: MetricAggregation;
  format: MetricFormat;
  unit?: string;
  dimensions: string[];
}

export interface ChartQuerySpec {
  dataSourceId: string;
  metric: string;
  timeRange: TimeRange;
  refreshIntervalMs: number;
  dimensions?: string[];
  filters?: Record<string, string | number | boolean>;
}

export interface ChartEncoding {
  x?: string;
  y?: string;
  color?: string;
  label?: string;
  value?: string;
}

export interface ChartStyle {
  theme?: ThemeMode | "system";
  seriesStyle?: "line" | "area" | "step" | "bar";
  colorIntent?: "primary" | "positive" | "negative" | "neutral";
  compact?: boolean;
}

export interface ChartInteractions {
  tooltip?: boolean;
  crosshair?: boolean;
  zoom?: boolean;
  rangeSwitcher?: boolean;
  linkedFilters?: boolean;
}

export interface ChartSpec {
  id: string;
  title: string;
  renderer: PanelRenderer;
  query: ChartQuerySpec;
  encoding: ChartEncoding;
  style?: ChartStyle;
  interactions?: ChartInteractions;
  layout: PanelLayout;
  description?: string;
}

export interface PanelLayout {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Dashboard {
  id: string;
  originDashboardId?: string;
  name: string;
  description: string;
  dataSourceId?: string;
  teamId: string;
  defaultTimeRange: TimeRange;
  refreshIntervalMs: number;
  panels: ChartSpec[];
}

export interface QueryColumn {
  key: string;
  label: string;
  type: "string" | "number" | "time" | "boolean";
  format?: MetricFormat;
  unit?: string;
}

export interface QueryRow {
  [key: string]: string | number | boolean;
}

/** Midnight UTC labels for Shanghai calendar days. No local timezone conversion. */
export interface RevenueDays {
  firstDay: number;
  lastDay: number;
  channels: { name: string; incomplete: boolean; missingDays: number[] }[];
}

export interface QueryResult {
  columns: QueryColumn[];
  rows: QueryRow[];
  meta: {
    metric: MetricDefinition;
    dataSource: DataSource;
    unit?: string;
    freshness: "live" | "cached" | "stale";
    generatedAt: string;
    previousValue?: number;
    warnings?: string[];
    revenueDays?: RevenueDays;
  };
}

export interface AlertRule {
  id: string;
  name: string;
  metricKey: string;
  condition: string;
  severity: "info" | "warning" | "critical";
  status: "enabled" | "disabled";
  lastTriggeredAt?: string;
}

export interface DashboardTemplate {
  id: string;
  name: string;
  category: "Revenue" | "DevOps" | "SaaS" | "AI" | "Ecommerce";
  description: string;
  panels: number;
}

export interface AppData {
  dataSources: DataSource[];
  metrics: MetricDefinition[];
  dashboard: Dashboard;
  dashboards?: Dashboard[];
  alerts: AlertRule[];
  templates: DashboardTemplate[];
}

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: "admin" | "member";
  apiKeyPrefix: string;
  apiKeyScope: "admin" | "user";
  createdAt: string;
  updatedAt: string;
}

export interface ManualRevenueEntry {
  id: string;
  channel: string;
  amount: number;
  currency: string;
  note: string;
  receivedAt: string;
  createdAt: string;
  updatedAt: string;
  createdBy?: string | null;
  createdByName?: string | null;
  createdByEmail?: string | null;
}

export interface AnalyticsProjectKeySummary {
  scope: "public" | "server";
  prefix: string;
  lastUsedAt?: string | null;
}

export interface AnalyticsProjectSummary {
  id: string;
  name: string;
  eventCount: number;
  lastEventAt?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  keys: AnalyticsProjectKeySummary[];
}

export interface AnalyticsStatusResponse {
  defaultProjectId: string;
  projects: AnalyticsProjectSummary[];
}

export interface AcquisitionSourceRow {
  source: string;
  landingViews: number;
  signupStarted: number;
  signups: number;
  conversionRate: number | null;
}

export interface AcquisitionSeriesPoint {
  ts: string;
  landingViews: number;
  signupStarted: number;
  signups: number;
}

export interface AcquisitionRecentEvent {
  eventId: string;
  name: string;
  anonymousId?: string | null;
  userId?: string | null;
  path?: string | null;
  source: string;
  occurredAt?: string | null;
  receivedAt?: string | null;
}

export interface AcquisitionSummaryResponse {
  project: {
    id: string;
    name: string;
  };
  range: {
    from: string;
    to: string;
  };
  kpis: {
    visitors: number;
    sessions: number;
    landingViews: number;
    signupStarted: number;
    signups: number;
    conversionRate: number | null;
  };
  sources: AcquisitionSourceRow[];
  series: AcquisitionSeriesPoint[];
  recentEvents: AcquisitionRecentEvent[];
}
