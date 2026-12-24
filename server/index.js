import express from "express";
import { mountFrontend } from "./frontend.js";
import { getCurrencyDisplayConfig } from "./currency.js";
import { migrateDatabase, pool, waitForDatabase } from "./database.js";
import {
  getCreemStatus,
  getCreemSummary,
  handleCreemWebhook,
  listCreemTransactions,
  queryCreemMetric,
  startCreemScheduler,
  syncCreem,
} from "./creem.js";
import {
  createManualRevenueEntry,
  deleteManualRevenueEntry,
  getManualRevenueStatus,
  listManualRevenueEntries,
  queryManualRevenueMetric,
  updateManualRevenueEntry,
} from "./manualRevenue.js";
import { morlane } from "./morlane.js";
import { MorlaneError } from "./morlane-api.js";
import { queryMorlaneMetric, queryHanfuPayMetric, queryRevenueMetric } from "./revenue.js";
import { hanfuPay } from "./hanfupay.js";
import { HanfuPayError } from "./hanfupay-api.js";
import {
  getSub2ApiStatus,
  querySub2ApiMetric,
  syncSub2Api,
} from "./sub2api.js";
import {
  getNl2PcbSchedulerStatus,
  getNl2PcbStatus,
  listNl2PcbFeedback,
  listNl2PcbJobs,
  listNl2PcbUsers,
  queryNl2PcbMetric,
  startNl2PcbScheduler,
  syncNl2Pcb,
} from "./nl2pcb.js";
import {
  createCollectionItem,
  createDashboardPanel,
  createSession,
  createUser,
  deleteCollectionItem,
  deleteDashboardPanel,
  deleteUser,
  findAuthBySecret,
  getAppState,
  listAuditLogs,
  listCollection,
  listUsers,
  loginUser,
  logoutSession,
  replaceAppState,
  rotateApiKey,
  updateCollectionItem,
  updateDashboardPanel,
} from "./store.js";
import {
  getZhupayStatus,
  getZhupaySummary,
  handleZhupayNotify,
  listZhupayOrders,
  queryZhupayMetric,
  startZhupayScheduler,
  syncZhupay,
} from "./zhupay.js";
import {
  getYizhifuStatus,
  getYizhifuSummary,
  handleYizhifuNotify,
  listYizhifuOrders,
  queryYizhifuMetric,
  startYizhifuScheduler,
  syncYizhifu,
} from "./yizhifu.js";
import {
  collectPayload,
  findCollectProjectBySecret,
  getAnalyticsClientConfig,
  getAcquisitionSummary,
  getAnalyticsStatus,
  isOriginAllowed,
  readCollectSecret,
} from "./analytics.js";

const port = Number(process.env.PORT ?? 80);

const app = express();

app.disable("x-powered-by");
app.use(express.json({
  limit: "2mb",
  verify: (req, _res, buffer) => {
    if (!/^\/api\/connectors\/(hanfupay|morlane)\//i.test(req.path)) req.rawBody = buffer.toString("utf8");
  },
}));
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", process.env.CORS_ORIGIN ?? "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-API-Key, X-DataOcean-Key");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }
  next();
});

const apiSpec = {
  auth: [
    "POST /api/auth/register",
    "POST /api/auth/login",
    "POST /api/auth/logout",
    "GET /api/auth/me",
    "POST /api/auth/api-key/rotate",
  ],
  state: [
    "GET /api/state",
    "GET /api/currency",
    "PUT /api/state",
    "POST /api/query/panel",
    "GET|POST /api/data-sources",
    "PATCH|DELETE /api/data-sources/:id",
    "GET|POST /api/metrics",
    "PATCH|DELETE /api/metrics/:id",
    "GET|POST /api/dashboards",
    "PATCH|DELETE /api/dashboards/:id",
    "POST /api/dashboards/:dashboardId/panels",
    "PATCH|DELETE /api/dashboards/:dashboardId/panels/:panelId",
    "GET|POST /api/alerts",
    "PATCH|DELETE /api/alerts/:id",
    "GET|POST /api/templates",
    "PATCH|DELETE /api/templates/:id",
  ],
  connectors: [
    "GET /api/connectors/zhupay/status",
    "POST /api/connectors/zhupay/sync",
    "GET /api/connectors/zhupay/scheduler",
    "GET /api/connectors/zhupay/summary",
    "GET /api/connectors/zhupay/orders",
    "GET /api/connectors/zhupay/notify",
    "GET /api/connectors/yizhifu/status",
    "POST /api/connectors/yizhifu/sync",
    "GET /api/connectors/yizhifu/scheduler",
    "GET /api/connectors/yizhifu/summary",
    "GET /api/connectors/yizhifu/orders",
    "GET /api/connectors/yizhifu/notify",
    "GET /api/connectors/morlane/status",
    "POST /api/connectors/morlane/test",
    "PUT /api/connectors/morlane/settings",
    "POST /api/connectors/morlane/sync",
    "GET /api/connectors/hanfupay/status",
    "POST /api/connectors/hanfupay/test",
    "PUT /api/connectors/hanfupay/settings",
    "POST /api/connectors/hanfupay/sync",
    "GET /api/connectors/creem/status",
    "POST /api/connectors/creem/sync",
    "GET /api/connectors/creem/scheduler",
    "GET /api/connectors/creem/summary",
    "GET /api/connectors/creem/transactions",
    "POST /api/connectors/creem/webhook",
    "GET /api/connectors/manual-revenue/status",
    "GET|POST /api/connectors/manual-revenue/entries",
    "PATCH|DELETE /api/connectors/manual-revenue/entries/:id",
    "GET /api/connectors/sub2api/status",
    "POST /api/connectors/sub2api/sync",
    "GET /api/connectors/nl2pcb/status",
    "GET /api/connectors/nl2pcb/scheduler",
    "POST /api/connectors/nl2pcb/sync",
    "GET /api/connectors/nl2pcb/users",
    "GET /api/connectors/nl2pcb/jobs",
    "GET /api/connectors/nl2pcb/feedback",
  ],
  analytics: [
    "GET /api/analytics/client-config",
    "POST /api/collect",
    "POST /api/collect/batch",
    "POST /api/webhooks/:source",
    "GET /api/analytics/status",
    "GET /api/analytics/acquisition",
  ],
  admin: ["GET /api/admin/users", "DELETE /api/admin/users/:userId", "GET /api/admin/audit-logs"],
};

function asyncRoute(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

function readBearerToken(req) {
  const header = req.get("authorization") ?? "";
  const match = header.match(/^bearer\s+(.+)$/i);
  return match?.[1]?.trim();
}

function readAuthSecret(req) {
  return req.get("x-api-key")?.trim() || readBearerToken(req);
}

function requireAuth(req, res, next) {
  const secret = readAuthSecret(req);
  if (!secret) {
    res.status(401).json({ error: { message: "Authentication required" } });
    return;
  }

  findAuthBySecret(secret)
    .then((auth) => {
      if (!auth) {
        res.status(401).json({ error: { message: "Invalid or expired credentials" } });
        return;
      }

      req.auth = auth;
      req.authSecret = secret;
      next();
    })
    .catch(next);
}

function requireAdmin(req, res, next) {
  if (req.auth?.user?.role !== "admin" || req.auth?.apiKeyScope === "user") {
    res.status(403).json({ error: { message: "Admin permission required" } });
    return;
  }
  next();
}

function assertObject(value, message = "Request body must be a JSON object") {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    const error = new Error(message);
    error.status = 400;
    throw error;
  }
}

function validateCredentials({ email, password }) {
  if (!email || !String(email).includes("@")) {
    const error = new Error("Valid email is required");
    error.status = 400;
    throw error;
  }
  if (!password || String(password).length < 8) {
    const error = new Error("Password must be at least 8 characters");
    error.status = 400;
    throw error;
  }
}

app.get("/api/health", asyncRoute(async (_req, res) => {
  await pool.query("select 1");
  res.json({ ok: true, service: "dataocean", database: "postgres" });
}));

app.get("/api/schema", (_req, res) => {
  res.json(apiSpec);
});

async function requireCollectProject(req, res, next, allowedScopes) {
  try {
    const project = await findCollectProjectBySecret(readCollectSecret(req), { allowedScopes });
    if (!project) {
      res.status(401).json({ error: { message: "Invalid DataOcean project key" } });
      return;
    }
    const origin = req.get("origin");
    if (!(await isOriginAllowed(project.id, origin))) {
      res.status(403).json({ error: { message: "Origin is not allowed for this project" } });
      return;
    }
    req.analyticsProject = project;
    next();
  } catch (error) {
    next(error);
  }
}

function requirePublicCollectProject(req, res, next) {
  void requireCollectProject(req, res, next, ["public", "server"]);
}

function requireServerCollectProject(req, res, next) {
  void requireCollectProject(req, res, next, ["server"]);
}

app.post("/api/collect", requirePublicCollectProject, asyncRoute(async (req, res) => {
  assertObject(req.body);
  res.status(202).json(await collectPayload({ project: req.analyticsProject, payload: req.body, req }));
}));

app.post("/api/collect/batch", requireServerCollectProject, asyncRoute(async (req, res) => {
  assertObject(req.body);
  res.status(202).json(await collectPayload({ project: req.analyticsProject, payload: req.body, req }));
}));

app.get("/api/analytics/client-config", requireServerCollectProject, asyncRoute(async (req, res) => {
  res.json(await getAnalyticsClientConfig({ project: req.analyticsProject }));
}));

app.post("/api/webhooks/:source", requireServerCollectProject, asyncRoute(async (req, res) => {
  assertObject(req.body);
  res.status(202).json(await collectPayload({
    project: req.analyticsProject,
    payload: {
      name: "webhook_received",
      properties: {
        source: req.params.source,
        payload: req.body,
      },
      context: {
        path: req.path,
        source: "webhook",
      },
    },
    req,
  }));
}));

app.post("/api/auth/register", asyncRoute(async (req, res) => {
  assertObject(req.body);
  validateCredentials(req.body);

  const { user, apiKey } = await createUser(req.body);
  const session = await createSession(user.id);
  res.status(201).json({ user, apiKey, ...session });
}));

app.post("/api/auth/login", asyncRoute(async (req, res) => {
  assertObject(req.body);
  validateCredentials(req.body);

  const result = await loginUser(req.body);
  res.json(result);
}));

app.post("/api/auth/logout", requireAuth, asyncRoute(async (req, res) => {
  if (req.auth?.type === "session") {
    await logoutSession(req.authSecret);
  }
  res.status(204).end();
}));

app.get("/api/auth/me", requireAuth, (req, res) => {
  res.json({ user: req.auth.user, authType: req.auth.type });
});

app.post("/api/auth/api-key/rotate", requireAuth, asyncRoute(async (req, res) => {
  const result = await rotateApiKey(req.auth.user.id);
  res.json(result);
}));

app.get("/api/admin/users", requireAuth, requireAdmin, asyncRoute(async (_req, res) => {
  res.json({ users: await listUsers() });
}));

app.delete("/api/admin/users/:userId", requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  res.json({ user: await deleteUser(req.params.userId, req.auth.user.id) });
}));

app.get("/api/admin/audit-logs", requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  res.json({ auditLogs: await listAuditLogs({ limit: req.query.limit }) });
}));

app.get("/api/analytics/status", requireAuth, requireAdmin, asyncRoute(async (_req, res) => {
  res.json(await getAnalyticsStatus());
}));

app.get("/api/analytics/acquisition", requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  res.json(await getAcquisitionSummary({
    projectId: req.query.projectId,
    from: req.query.from,
    to: req.query.to,
    limit: req.query.limit,
  }));
}));

app.get("/api/state", requireAuth, asyncRoute(async (_req, res) => {
  res.json(await getAppState());
}));

app.get("/api/currency", requireAuth, (_req, res) => {
  res.json(getCurrencyDisplayConfig());
});

app.put("/api/state", requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  assertObject(req.body);
  res.json(await replaceAppState(req.body, req.auth.user.id));
}));

app.post("/api/query/panel", requireAuth, asyncRoute(async (req, res) => {
  assertObject(req.body);
  const panel = req.body;
  const state = await getAppState();
  const dataSource = state.dataSources.find((item) => item.id === panel.query?.dataSourceId);
  const metric = state.metrics.find((item) => item.key === panel.query?.metric || item.id === panel.query?.metric);

  if (!dataSource || !metric) {
    const error = new Error("Panel query references an unknown data source or metric");
    error.status = 404;
    throw error;
  }

  if (dataSource.kind === "zhupay") {
    res.json(await queryZhupayMetric({ dataSource, metric, query: panel.query }));
    return;
  }

  if (dataSource.kind === "yizhifu") {
    res.json(await queryYizhifuMetric({ dataSource, metric, query: panel.query }));
    return;
  }

  if (dataSource.kind === "morlane") {
    res.json(await queryMorlaneMetric({ dataSource, metric, query: panel.query }));
    return;
  }

  if (dataSource.kind === "hanfupay") {
    res.json(await queryHanfuPayMetric({ dataSource, metric, query: panel.query }));
    return;
  }

  if (dataSource.kind === "creem") {
    res.json(await queryCreemMetric({ dataSource, metric, query: panel.query }));
    return;
  }

  if (dataSource.kind === "aggregate") {
    res.json(await queryRevenueMetric({ dataSource, metric, query: panel.query }));
    return;
  }

  if (dataSource.kind === "manual") {
    res.json(await queryManualRevenueMetric({ dataSource, metric, query: panel.query }));
    return;
  }

  if (dataSource.kind === "sub2api") {
    res.json(await querySub2ApiMetric({ dataSource, metric, query: panel.query }));
    return;
  }

  if (dataSource.kind === "nl2pcb") {
    res.json(await queryNl2PcbMetric({ dataSource, metric, query: panel.query }));
    return;
  }

  {
    const error = new Error(`Server-side connector is not implemented for ${dataSource.kind}`);
    error.status = 501;
    throw error;
  }
}));

app.get("/api/connectors/zhupay/status", requireAuth, asyncRoute(async (_req, res) => {
  res.json(await getZhupayStatus());
}));

app.get("/api/connectors/zhupay/scheduler", requireAuth, asyncRoute(async (_req, res) => {
  const status = await getZhupayStatus();
  res.json(status.scheduler);
}));

app.get("/api/connectors/zhupay/summary", requireAuth, asyncRoute(async (_req, res) => {
  res.json(await getZhupaySummary());
}));

app.get("/api/connectors/zhupay/orders", requireAuth, asyncRoute(async (req, res) => {
  res.json({ orders: await listZhupayOrders({ limit: req.query.limit }) });
}));

app.post("/api/connectors/zhupay/sync", requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  res.json(await syncZhupay({
    maxPages: req.body?.maxPages,
    limit: req.body?.limit,
  }));
}));

app.get("/api/connectors/zhupay/notify", asyncRoute(async (req, res) => {
  await handleZhupayNotify(req.query);
  res.type("text/plain").send("success");
}));

app.get("/api/connectors/yizhifu/status", requireAuth, asyncRoute(async (_req, res) => {
  res.json(await getYizhifuStatus());
}));

app.get("/api/connectors/yizhifu/scheduler", requireAuth, asyncRoute(async (_req, res) => {
  const status = await getYizhifuStatus();
  res.json(status.scheduler);
}));

app.get("/api/connectors/yizhifu/summary", requireAuth, asyncRoute(async (_req, res) => {
  res.json(await getYizhifuSummary());
}));

app.get("/api/connectors/yizhifu/orders", requireAuth, asyncRoute(async (req, res) => {
  res.json({ orders: await listYizhifuOrders({ limit: req.query.limit }) });
}));

app.post("/api/connectors/yizhifu/sync", requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  res.json(await syncYizhifu({
    maxPages: req.body?.maxPages,
    limit: req.body?.limit,
  }));
}));

app.get("/api/connectors/yizhifu/notify", asyncRoute(async (req, res) => {
  await handleYizhifuNotify(req.query);
  res.type("text/plain").send("success");
}));

for (const [path, connector] of [["/api/connectors/hanfupay", hanfuPay], ["/api/connectors/morlane", morlane]]) {
  app.use(path, (_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  });
  app.get(path + "/status", requireAuth, asyncRoute(async (req, res) => {
    const admin = req.auth.user.role === "admin" && req.auth.apiKeyScope !== "user";
    res.json(await connector.status(admin));
  }));
  app.post(path + "/test", requireAuth, requireAdmin, asyncRoute(async (req, res) => {
    assertObject(req.body);
    res.json(await connector.check(req.body));
  }));
  app.put(path + "/settings", requireAuth, requireAdmin, asyncRoute(async (req, res) => {
    assertObject(req.body);
    res.json(await connector.save(req.body, req.auth.user.id));
  }));
  app.post(path + "/sync", requireAuth, requireAdmin, asyncRoute(async (_req, res) => {
    res.json(await connector.sync());
  }));
}

app.get("/api/connectors/creem/status", requireAuth, asyncRoute(async (_req, res) => {
  res.json(await getCreemStatus());
}));

app.get("/api/connectors/creem/scheduler", requireAuth, asyncRoute(async (_req, res) => {
  const status = await getCreemStatus();
  res.json(status.scheduler);
}));

app.get("/api/connectors/creem/summary", requireAuth, asyncRoute(async (_req, res) => {
  res.json(await getCreemSummary());
}));

app.get("/api/connectors/creem/transactions", requireAuth, asyncRoute(async (req, res) => {
  res.json({ transactions: await listCreemTransactions({ limit: req.query.limit }) });
}));

app.post("/api/connectors/creem/sync", requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  res.json(await syncCreem({
    maxPages: req.body?.maxPages,
    pageSize: req.body?.pageSize,
  }));
}));

app.post("/api/connectors/creem/webhook", asyncRoute(async (req, res) => {
  const result = await handleCreemWebhook({
    rawBody: req.rawBody,
    signature: req.get("creem-signature"),
    body: req.body,
  });
  res.json(result);
}));

app.get("/api/connectors/manual-revenue/status", requireAuth, asyncRoute(async (_req, res) => {
  res.json(await getManualRevenueStatus());
}));

app.get("/api/connectors/manual-revenue/entries", requireAuth, asyncRoute(async (req, res) => {
  res.json({ entries: await listManualRevenueEntries({ limit: req.query.limit }) });
}));

app.post("/api/connectors/manual-revenue/entries", requireAuth, asyncRoute(async (req, res) => {
  assertObject(req.body);
  res.status(201).json({ entry: await createManualRevenueEntry(req.body, req.auth.user) });
}));

app.patch("/api/connectors/manual-revenue/entries/:id", requireAuth, asyncRoute(async (req, res) => {
  assertObject(req.body);
  res.json({ entry: await updateManualRevenueEntry(req.params.id, req.body, req.auth.user) });
}));

app.delete("/api/connectors/manual-revenue/entries/:id", requireAuth, asyncRoute(async (req, res) => {
  res.json({ entry: await deleteManualRevenueEntry(req.params.id, req.auth.user) });
}));

app.get("/api/connectors/sub2api/status", requireAuth, asyncRoute(async (_req, res) => {
  res.json(await getSub2ApiStatus());
}));

app.post("/api/connectors/sub2api/sync", requireAuth, requireAdmin, asyncRoute(async (_req, res) => {
  res.json(await syncSub2Api());
}));

app.get("/api/connectors/nl2pcb/status", requireAuth, asyncRoute(async (_req, res) => {
  res.json(await getNl2PcbStatus());
}));

app.get("/api/connectors/nl2pcb/scheduler", requireAuth, asyncRoute(async (_req, res) => {
  res.json(getNl2PcbSchedulerStatus());
}));

app.get("/api/connectors/nl2pcb/users", requireAuth, asyncRoute(async (req, res) => {
  res.json({ users: await listNl2PcbUsers({ limit: req.query.limit }) });
}));

app.get("/api/connectors/nl2pcb/jobs", requireAuth, asyncRoute(async (req, res) => {
  res.json({ jobs: await listNl2PcbJobs({ limit: req.query.limit }) });
}));

app.get("/api/connectors/nl2pcb/feedback", requireAuth, asyncRoute(async (req, res) => {
  res.json({ feedback: await listNl2PcbFeedback({ limit: req.query.limit }) });
}));

app.post("/api/connectors/nl2pcb/sync", requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  res.json(await syncNl2Pcb({ limit: req.body?.limit }));
}));

for (const slug of ["data-sources", "metrics", "dashboards", "alerts", "templates"]) {
  app.get(`/api/${slug}`, requireAuth, asyncRoute(async (_req, res) => {
    res.json({ items: await listCollection(slug) });
  }));

  app.post(`/api/${slug}`, requireAuth, requireAdmin, asyncRoute(async (req, res) => {
    assertObject(req.body);
    res.status(201).json(await createCollectionItem(slug, req.body, req.auth.user.id));
  }));

  app.patch(`/api/${slug}/:id`, requireAuth, requireAdmin, asyncRoute(async (req, res) => {
    assertObject(req.body);
    res.json(await updateCollectionItem(slug, req.params.id, req.body, req.auth.user.id));
  }));

  app.delete(`/api/${slug}/:id`, requireAuth, requireAdmin, asyncRoute(async (req, res) => {
    res.json(await deleteCollectionItem(slug, req.params.id, req.auth.user.id));
  }));
}

app.post("/api/dashboards/:dashboardId/panels", requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  assertObject(req.body);
  res.status(201).json(await createDashboardPanel(req.params.dashboardId, req.body, req.auth.user.id));
}));

app.patch("/api/dashboards/:dashboardId/panels/:panelId", requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  assertObject(req.body);
  res.json(await updateDashboardPanel(req.params.dashboardId, req.params.panelId, req.body, req.auth.user.id));
}));

app.delete("/api/dashboards/:dashboardId/panels/:panelId", requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  res.json(await deleteDashboardPanel(req.params.dashboardId, req.params.panelId, req.auth.user.id));
}));

mountFrontend(app);

app.use((req, res) => {
  res.status(404).json({ error: { message: "Not found" } });
});

app.use((error, req, res, _next) => {
  const status = Number(error.status ?? 500);
  if (req.path.toLowerCase().startsWith("/api/connectors/morlane/")) {
    const message = error instanceof MorlaneError ? error.message :
      status < 500 ? "Invalid Morlane settings" : "Morlane synchronization failed";
    res.status(status).set("Cache-Control", "no-store").json({ error: { message } });
    return;
  }
  if (req.path.toLowerCase().startsWith("/api/connectors/hanfupay/")) {
    const message = error instanceof HanfuPayError ? error.message :
      status < 500 ? "Invalid HanfuPay request" : "HanfuPay synchronization failed";
    res.status(status).set("Cache-Control", "no-store").json({ error: { message } });
    return;
  }
  if (status >= 500) {
    console.error(error);
  }
  res.status(status).json({
    error: {
      message: error.message ?? "Internal server error",
    },
  });
});

await waitForDatabase();
await migrateDatabase();

app.listen(port, "0.0.0.0", () => {
  console.log(`DataOcean API listening on ${port}`);
  startZhupayScheduler();
  startYizhifuScheduler();
  hanfuPay.start();
  morlane.start();
  startCreemScheduler();
  startNl2PcbScheduler();
});
