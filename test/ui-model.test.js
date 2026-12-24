import assert from "node:assert/strict";
import test from "node:test";
import { defaultAppState } from "../server/defaultState.js";
import { apiClient, clearStoredToken, setStoredToken } from "../src/api/client.ts";
import { describeIssue } from "../src/lib/coverage.ts";
import { convertMetricValue, dateLabel, exportRecords, formatMetricValue, rawCurrency } from "../src/lib/format.ts";
import { boards, makeSeries, panelFor, rangesFor, rendererFor, splitRevenue } from "../src/lib/panels.ts";

test("project status shares a pending read, retries failures and resets between sign-ins", async (t) => {
  const storage = new Map();
  const localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  };
  Object.defineProperty(globalThis, "window", { configurable: true, value: { localStorage } });
  t.after(() => {
    clearStoredToken();
    delete globalThis.window;
  });
  let calls = 0;
  const pending = Promise.withResolvers();
  t.mock.method(globalThis, "fetch", async (url) => {
    assert.equal(url, "/api/analytics/status");
    calls++;
    if (calls === 1) return Response.json({ error: { message: "Unavailable" } }, { status: 503 });
    if (calls === 2) return pending.promise;
    return Response.json({ projects: [], defaultProjectId: "new" });
  });
  setStoredToken("first");
  const first = apiClient.getAnalyticsStatus();
  assert.equal(apiClient.getAnalyticsStatus(), first);
  await assert.rejects(first, { status: 503 });
  const retry = apiClient.getAnalyticsStatus();
  assert.equal(apiClient.getAnalyticsStatus(), retry);
  clearStoredToken();
  setStoredToken("second");
  assert.equal((await apiClient.getAnalyticsStatus()).defaultProjectId, "new");
  pending.resolve(Response.json({ projects: [], defaultProjectId: "old" }));
  assert.equal((await retry).defaultProjectId, "old");
  assert.equal((await apiClient.getAnalyticsStatus()).defaultProjectId, "new");
  assert.equal(calls, 4);
});

test("display precision is request-only and keeps the original currency through display and CSV", async (t) => {
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { localStorage: { getItem: () => null } },
  });
  t.after(() => {
    delete globalThis.window;
  });
  const rate = 0.146172;
  const options = { displayCurrency: "CNY", rates: { USD: { CNY: 1 / rate } } };
  const panel = { query: { metric: "aggregate_today_revenue" } };
  const sent = [];
  t.mock.method(globalThis, "fetch", async (_, init) => {
    const query = JSON.parse(init.body).query;
    sent.push(query);
    return Response.json({ rows: [{ value: query.moneyPrecision === "full" ? 469.2 * rate : 68.58 }] });
  });
  const result = await apiClient.executePanel(panel, { moneyPrecision: "full" });
  await apiClient.executePanel(panel);
  assert.deepEqual(sent, [
    { metric: "aggregate_today_revenue", moneyPrecision: "full" },
    { metric: "aggregate_today_revenue" },
  ]);
  assert.equal(formatMetricValue(result.rows[0].value, "currency", "USD", "zh-CN", options), "¥469.20");
  const columns = [{ key: "normalized_value", type: "number", format: "currency", unit: "USD" }];
  assert.deepEqual(exportRecords(columns, [{ normalized_value: 6.9 * rate }], options), [["CNY"], [6.9]]);
  assert.deepEqual(exportRecords(columns, [{ normalized_value: 1.005 }], {}), [["USD"], [1.01]]);
});

test("metric previews follow the source, renderer and cadence of shipped panels", () => {
  const state = { ...defaultAppState, dashboard: defaultAppState.dashboards[0] };
  for (const board of boards(state)) {
    for (const p of board.panels) {
      const metric = state.metrics.find((m) => m.key === p.query.metric);
      const preview = panelFor(metric, state);
      assert.equal(preview.query.metric, metric.key);
      assert.equal(preview.query.dataSourceId, p.query.dataSourceId);
      assert.equal(preview.query.refreshIntervalMs, p.query.refreshIntervalMs);
      assert.equal(preview.renderer, p.renderer);
      assert.equal(rendererFor(metric.key), p.renderer, metric.key);
    }
  }
  assert.equal(rendererFor("manual_recent_entries"), "table");
  assert.equal(rendererFor("manual_revenue_trend"), "lightweight-timeseries");
  assert.deepEqual(boards({ dashboard: state.dashboard }), [state.dashboard]);
});

test("period labels describe the actual window that each connector queries", () => {
  const choices = (key) => Object.fromEntries(rangesFor(key, false).map((r) => [r.value, r.label]));
  assert.deepEqual(choices("aggregate_revenue_trend"), { "1w": "7D", "1m": "30D", all: "1Y" });
  assert.equal(choices("aggregate_revenue_entries")["1h"], "1h");
  assert.equal(choices("nl2pcb_activity_trend")["1h"], "24h");
  assert.equal(choices("creem_revenue_trend").all, "1Y");
  assert.equal(choices("sub2api_profit_trend").all, "All");
});

test("channel composition excludes Total, retains rounded daily totals and keeps stable colors", () => {
  const rows = [
    { timestamp: 20, series: "Total", value: 6.01 },
    { timestamp: 20, series: "Creem", value: 2 },
    { timestamp: 10, series: "Total", value: 5 },
    { timestamp: 20, series: "Manual", value: 4 },
    { timestamp: 10, series: "Creem", value: 5 },
    { timestamp: 0, series: "Missing", value: null },
  ];
  const series = makeSeries(rows, "Revenue", 2);
  const { parts, sum, total, reported } = splitRevenue(series);
  assert.deepEqual(
    parts.map((p) => [p.name, p.value]),
    [
      ["Creem", 14],
      ["Manual", 8],
    ],
  );
  assert.equal(sum, 22);
  assert.equal(reported, 22.02);
  assert.deepEqual(
    total.points.map((p) => p.time),
    [10, 20],
  );
  assert.equal(parts[1].color, makeSeries([rows[3]], "Revenue")[0].color);
  assert.deepEqual(makeSeries([], "Revenue"), []);
  assert.deepEqual(makeSeries([{ timestamp: 0, value: 0 }], "Revenue")[0].points, [{ time: 0, value: 0 }]);
});

test("unavailable FX never relabels an amount and native ledger precision is preserved", () => {
  const options = { displayCurrency: "CNY", rates: { USD: { CNY: 7 } } };
  assert.equal(formatMetricValue(2, "currency", "USD", "en-US", options), "¥14.00");
  assert.equal(formatMetricValue(2, "currency", "USDT", "en-US", options), "¥14.00");
  assert.equal(formatMetricValue(2, "currency", "USD", "en-US", { displayCurrency: "CNY" }), "$2.00");
  assert.deepEqual(convertMetricValue(2, "currency", "INR", options), { value: 2, unit: "INR" });
  assert.equal(formatMetricValue(2, "number", "USD", "en-US", options), "2");
  assert.equal(formatMetricValue(NaN, "currency", "CNY", "en-US", options), "—");
  assert.equal(rawCurrency(0.00000001, "USD", "en-US", true), "$0.00000001");
  assert.equal(rawCurrency(0.00000001, "USDC", "en-US", true), "0.00000001 USDC");
  assert.equal(dateLabel(1735689600, "zh-CN", true), "2025-01-01");
  assert.equal(dateLabel(null, "zh-CN"), "—");
});

test("CSV export follows display currency and keeps original amounts, dates and missing values", () => {
  const columns = [
    { key: "received_at", type: "time", label: "Received" },
    { key: "amount", type: "number", label: "Amount" },
    { key: "currency", type: "string", label: "Currency" },
    { key: "normalized_value", type: "number", format: "currency", unit: "USD", label: "USD" },
  ];
  const rows = [
    { received_at: 1735689600, received_at_date_only: true, amount: 2, currency: "USD", normalized_value: 2 },
    { received_at: 0, amount: 12, currency: "INR" },
  ];
  assert.deepEqual(exportRecords(columns, rows, { displayCurrency: "CNY", rates: { USD: { CNY: 7.2 } } }), [
    ["Received (UTC)", "Amount", "Currency", "CNY"],
    ["2025-01-01", 2, "USD", 14.4],
    ["1970-01-01T00:00:00.000Z", 12, "INR", ""],
  ]);
});

test("coverage messages explain missing exchange rates, unavailable sources and stale records", () => {
  const missing = "Missing DATAOCEAN_FX_BRL_TO_USD; Creem BRL rows are excluded from aggregate total.";
  assert.match(describeIssue(missing, true), /Creem.*BRL.*USD.*未计入/);
  assert.match(describeIssue(missing, false), /BRL to USD/);
  assert.match(
    describeIssue("Sub2API aggregate revenue is unavailable: Sub2API request timed out", true),
    /Sub2API.*超时/,
  );
  assert.match(describeIssue("Zhupay sync failed. Stored data may be out of date.", true), /同步失败/);
  assert.equal(describeIssue("Custom warning", true), "Custom warning");
});

test("Morlane uses distinct chart colors, stablecoin units and daily time ranges", () => {
  const source = defaultAppState.dataSources.find(s => s.kind === "morlane");
  const board = boards(defaultAppState).find(b => b.dataSourceId === source.id);
  assert.equal(board.panels.length, 6);
  for (const panel of board.panels) assert.equal(panel.renderer, rendererFor(panel.query.metric));
  assert.deepEqual(rangesFor("morlane_revenue_trend", true).map(r => r.value), ["1w","1m","all"]);
  const channels = ["Total","Yizhifu","Creem","Zhupay","Manual","Sub2API","HanfuPay","Morlane"];
  const series = makeSeries(channels.map(series => ({series,timestamp:1,value:1})), "Total");
  assert.equal(new Set(series.map(s => s.color)).size, channels.length);
  assert.equal(convertMetricValue(5, "currency", "USDC", { displayCurrency:"CNY", rates:{ USD:{CNY:7} } }).value,35);
  assert.match(describeIssue("Grant only payments:read to the Morlane key", true), /仅读取支付/);
});
