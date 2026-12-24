import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { normalizeMorlanePayment, readMorlaneBatch, verifyMorlaneKey } from "../server/morlane-api.js";
import { connectorVault } from "../server/connectorVault.js";

const config = {
  apiKey: "ml_live_" + randomUUID().replaceAll("-", ""),
  onlyTopups: false,
  merchantId: "mch_demo",
};
const active = {
  merchantId: config.merchantId,
  scopes: ["payments:read"],
  environment: "live",
  expiresAt: new Date(Date.now() + 90 * 86400000).toISOString(),
};
const now = new Date().toISOString();
const early = new Date(Date.now() - 2 * 86400000).toISOString();
const payment = (id, extra = {}) => ({
  id,
  orderId: "order_" + id,
  merchantId: config.merchantId,
  environment: "live",
  asset: "USDC",
  network: "Base",
  status: "paid",
  amountPolicy: "exact",
  expectedAmount: "5.01",
  receivedAmount: "5.010001",
  feeAmount: "0.01",
  updatedAt: now,
  createdAt: early,
  metadata: {
    source: "0-0",
    purpose: "top_up",
    requestId: "ref_" + id,
    customerEmail: "do-not-store@example.com",
    clientIp: "do-not-store",
  },
  depositAddress: "do-not-store",
  txHash: "do-not-store",
  ...extra,
});
const page = (data, nextCursor, through = now) =>
  Response.json({
    data,
    nextCursor,
    hasMore: !!nextCursor,
    updatedThrough: through,
  });

test("Morlane only calls the fixed read endpoints, rejects excess scopes and never relays provider errors", async () => {
  const calls = [];
  const fetcher = async (input, options) => {
    const url = new URL(input);
    assert.equal(url.origin, "https://morlane.fugue.pro");
    assert.equal(options.method, "GET");
    assert.equal(options.redirect, "error");
    assert.equal(options.headers.Authorization, "Bearer " + config.apiKey);
    assert.ok(!input.includes(config.apiKey));
    assert.ok(!options.body);
    calls.push(url.pathname);
    if (url.pathname.endsWith("/self")) return Response.json({ data: active });
    assert.equal(url.searchParams.get("metadataSource"), "0-0");
    assert.equal(url.searchParams.get("metadataPurpose"), "top_up");
    return page([payment("p")]);
  };
  const verified = await verifyMorlaneKey(config.apiKey, fetcher);
  assert.deepEqual(verified, { merchantId: config.merchantId, expiresAt: active.expiresAt });
  assert.equal((await readMorlaneBatch({ ...config, onlyTopups: true }, {}, 1, fetcher)).rows.length, 1);
  assert.deepEqual(calls, ["/api/v1/api-keys/self", "/api/v1/payments"]);
  await assert.rejects(verifyMorlaneKey("ml_test_sandbox", fetcher), /live/);
  for (const scopes of [
    ["orders:read"],
    ["payments:read", "payments:create"],
    ["payments:read", "payments:refund"],
    ["*"],
  ]) {
    await assert.rejects(
      verifyMorlaneKey(config.apiKey, async () => Response.json({ data: { ...active, scopes } })),
      /only payments:read/,
    );
  }
  for (const fetchError of [
    async () => {
      throw new Error(config.apiKey);
    },
    async () => new Response(config.apiKey, { status: 403 }),
    async () => new Response(config.apiKey),
  ]) {
    await assert.rejects(
      verifyMorlaneKey(config.apiKey, fetchError),
      (err) => !String(err).includes(config.apiKey),
    );
  }
});

test("Morlane uses cumulative credits, not intent or pending amounts, and strips private fields", () => {
  const normalize = (extra) => normalizeMorlanePayment(payment("p", extra), config);
  assert.equal(normalize({ status: "overpaid" }).amount, "5.010001");
  assert.equal(normalize({ status: "partially_paid" }).amount, "0");
  for (const status of ["late_paid", "confirming", "partially_paid", "overpaid", "paid"]) {
    const item = normalize({
      status,
      amountPolicy: "actual_received",
      creditedAmount: "3.234567",
      creditedDelta: "0.001",
    });
    assert.equal(item.amount, "3.234567");
    assert.ok(!JSON.stringify(item).includes("do-not-store"));
  }
  for (const status of ["cancelled", "under_review", "failed", "waiting_payment", "expired", "wrong_asset"]) {
    assert.equal(normalize({ status, amountPolicy: "actual_received", creditedAmount: "50" }).amount, "0");
  }
  for (const purpose of ["merchant_funding", "gas_wallet_funding", "asset_reserve_funding"]) {
    assert.equal(normalize({ metadata: { purpose } }).amount, "0");
  }
  assert.equal(normalize({ receivedAsset: "USDT", receivedNetwork: "Polygon" }).asset, "USDT");
  assert.equal(normalize({ asset: "XYZ" }).unsupported, true);
  assert.equal(normalize({ asset: "XYZ" }).amount, "0");
  assert.throws(() => normalize({ receivedAmount: "1e9" }), /Invalid/);
  assert.throws(() => normalize({ merchantId: "other" }), /mismatch/);
  assert.throws(() => normalize({ environment: "test" }), /mismatch/);
  assert.throws(() => normalize({ environment: "" }), /mismatch/);
  assert.throws(
    () => normalizeMorlanePayment(payment("p", { metadata: {} }), { ...config, onlyTopups: true }),
    /Invalid/,
  );
});

test("Polygon USDC.e requires explicit equivalent settlement and keeps its token identity", () => {
  const bridged = payment("bridged", {
    status: "partially_paid",
    network: "Polygon",
    amountPolicy: "actual_received",
    creditedAmount: "5.000000",
    receivedAsset: "USDC.e",
    receivedNetwork: "Polygon",
    acceptedEquivalent: true,
    settlementAsset: "USDC",
    settlementNetwork: "Polygon",
  });
  const row = normalizeMorlanePayment(bridged, config);
  assert.equal(row.amount, "5.000000");
  assert.equal(row.asset, "USDC.E");
  assert.equal(row.unsupported, false);
  for (const change of [
    { acceptedEquivalent: false },
    { acceptedEquivalent: "true" },
    { settlementAsset: "USDT" },
    { settlementNetwork: undefined },
    { receivedNetwork: "Base" },
    { receivedAsset: "OTHER" },
  ]) {
    const unsupported = normalizeMorlanePayment({ ...bridged, ...change }, config);
    assert.equal(unsupported.amount, "0");
    assert.equal(unsupported.fee, "0");
    assert.equal(unsupported.unsupported, true);
  }
});

test("cursor traversal detects inconsistent pages and resumes the exact window", async () => {
  const first = await readMorlaneBatch(config, { after: early }, 1, async () =>
    page([payment("p1")], "next"),
  );
  assert.equal(first.cursor, "next");
  const last = await readMorlaneBatch(config, first, 2, async (url) => {
    const params = new URL(url).searchParams;
    assert.equal(params.get("cursor"), "next");
    assert.equal(params.get("updatedAfter"), early);
    return page([payment("p2")]);
  });
  assert.equal(last.cursor, null);
  await assert.rejects(
    readMorlaneBatch(config, first, 2, async () => page([payment("p2")], "next")),
    /stalled/,
  );
  await assert.rejects(
    readMorlaneBatch(config, {}, 2, async () => page([payment("p2")], "same")),
    /stalled/,
  );
  await assert.rejects(
    readMorlaneBatch(config, first, 2, async () => page([payment("p2")], null, early)),
    /Invalid/,
  );
  await assert.rejects(
    readMorlaneBatch(config, {}, 2, async () => Response.json({ data: [] })),
    /Invalid/,
  );
});

test(
  "Morlane SQL import, encrypted rotation, pagination, refunds, dates and revenue reconciliation",
  {
    skip: !process.env.TEST_DATABASE_URL,
  },
  async (t) => {
    const schema = "test_" + randomUUID().replaceAll("-", "");
    const url = new URL(process.env.TEST_DATABASE_URL);
    url.searchParams.set("options", "-c search_path=" + schema);
    process.env.DATABASE_URL = url.toString();
    process.env.DATAOCEAN_REPORTING_CURRENCY = "USD";
    delete process.env.SUB2API_ADMIN_API_KEY;
    const { pool, revenuePool, migrateDatabase } = await import("../server/database.js");
    const { createMorlaneConnector } = await import("../server/morlane.js");
    const { queryMorlaneMetric, queryRevenueMetric } = await import("../server/revenue.js");
    const dir = await mkdtemp(join(tmpdir(), "morlane-read-"));
    await pool.query("create schema " + schema);
    t.after(async () => {
      if (revenuePool !== pool) await revenuePool.end();
      await pool.query("drop schema " + schema + " cascade");
      await pool.end();
      await rm(dir, { recursive: true });
    });
    await migrateDatabase();
    const state = async () =>
      (await pool.query("select value from app_state where key='main'")).rows[0].value;
    const old = await state();
    old.dataSources = old.dataSources.filter((x) => x.kind !== "morlane");
    old.metrics = old.metrics.filter((x) => !x.key.startsWith("morlane_"));
    old.dashboards = old.dashboards.filter((x) => x.id !== "dashboard-morlane-revenue");
    await pool.query("update app_state set value=$1 where key='main'", [old]);
    await migrateDatabase();
    const previous = await state();
    previous.dataSources.find((x) => x.kind === "morlane").description =
      "Live USDC and USDT payments, excluding confirmed refunds and internal funding.";
    previous.metrics.find((x) => x.key === "morlane_total_revenue").description = "Custom formula label";
    await pool.query("update app_state set value=$1 where key='main'", [previous]);
    await migrateDatabase();
    const app = await state();
    assert.match(app.dataSources.find((x) => x.kind === "morlane").description, /USDC\.e/);
    assert.equal(app.metrics.find((x) => x.key === "morlane_total_revenue").description, "Custom formula label");
    assert.equal(app.dataSources.filter((x) => x.kind === "morlane").length, 1);
    assert.equal(app.metrics.filter((x) => x.key.startsWith("morlane_")).length, 7);
    assert.equal(app.dashboards.filter((x) => x.id === "dashboard-morlane-revenue").length, 1);
    const ask = (key) => {
      const metric = app.metrics.find((m) => m.key === key);
      const dataSource = app.dataSources.find((s) => s.id === metric.dataSourceId);
      const execute = key.startsWith("morlane_") ? queryMorlaneMetric : queryRevenueMetric;
      return execute({ dataSource, metric, query: { timeRange: "all", moneyPrecision: "full" } });
    };
    const value = async (key) => (await ask(key)).rows[0]?.value;
    const vault = connectorVault(dir);
    const receipt = (id, money, when) => ({
      receiptKey: id,
      amount: money,
      observedAt: when,
      confirmed: true,
      canonical: true,
      status: "confirmed",
      paymentId: "multi",
    });
    const records = [
      payment("one"),
      payment("multi", {
        amountPolicy: "actual_received",
        asset: "USDT",
        network: "Tron",
        status: "partially_paid",
        creditedAmount: "1.100003",
        feeAmount: "0.02",
        receipts: [receipt("a", "0.100001", early), receipt("b", "1.000002", now)],
      }),
      payment("other", {
        receivedAmount: "2",
        metadata: { source: "web" },
        network: "Polygon",
        receivedAsset: "USDC.E",
        receivedNetwork: "Polygon",
        acceptedEquivalent: true,
        settlementAsset: "USDC",
        settlementNetwork: "Polygon",
      }),
      payment("wallet", { metadata: { purpose: "merchant_funding" } }),
      payment("unpaid", { status: "waiting_payment" }),
    ];
    let requests = [];
    let fetchPage = (u) =>
      u.searchParams.get("cursor") ? page(records.slice(2)) : page(records.slice(0, 2), "p2");
    const fetcher = async (input) => {
      const u = new URL(input);
      if (u.pathname.endsWith("/self")) return Response.json({ data: active });
      requests.push(u);
      return fetchPage(u);
    };
    const connector = createMorlaneConnector(vault, fetcher);
    const setup = { ...config, syncEnabled: true };
    assert.equal((await connector.status()).configured, false);
    assert.equal((await connector.check(setup)).firstPageCount, 2);
    assert.equal((await connector.status()).configured, false);
    await assert.rejects(connector.save({ ...setup, merchantId: "wrong" }, null), /Test this/);
    assert.equal((await connector.save(setup, null)).moreHistory, true);
    const initial = await connector.status(true);
    assert.ok(initial.historyPending);
    assert.equal(initial.merchantId, config.merchantId);
    assert.equal((await connector.status()).merchantId, undefined);
    assert.equal(JSON.stringify(initial).includes(config.apiKey), false);
    const stored = async () => (await pool.query("select * from morlane_settings")).rows[0];
    assert.equal((await stored()).sealed_key.includes(config.apiKey), false);
    assert.equal((await stored()).checkpoint, null);
    const restart = createMorlaneConnector(connectorVault(dir), fetcher);
    await Promise.all([restart.sync(), restart.sync()]);
    assert.equal(requests.filter((u) => u.searchParams.get("cursor") === "p2").length, 1);
    assert.equal((await restart.status()).historyPending, false);
    assert.ok((await stored()).checkpoint);
    assert.equal(await value("morlane_total_revenue"), 8.110004);
    assert.equal(await value("aggregate_total_revenue"), 8.110004);
    assert.equal(await value("aggregate_today_revenue"), 8.010003);
    assert.equal(await value("aggregate_transaction_count"), 3);
    assert.equal(await value("morlane_fees"), 0.04);
    const entries = (await ask("aggregate_revenue_entries")).rows;
    assert.equal(entries.length, 3);
    assert.equal(entries.find((x) => x.currency === "USDT").amount, 1.100003);
    assert.equal(entries.find((x) => x.currency === "USDC.E").normalized_value, 2);
    assert.deepEqual(
      (await ask("aggregate_revenue_trend")).rows.filter((r) => r.series === "Morlane").map((r) => r.value),
      [0.100001, 8.010003],
    );
    assert.equal((await ask("morlane_recent_orders")).rows.length, 4);
    const saved = await pool.query("select * from morlane_payments");
    assert.ok(!JSON.stringify(saved.rows).includes("do-not-store"));
    fetchPage = () => page(records);
    await restart.sync();
    assert.ok(requests.at(-1).searchParams.has("updatedAfter"));
    assert.equal(await value("aggregate_total_revenue"), 8.110004);
    fetchPage = () => page([payment("one", { status: "refunding" })]);
    await restart.sync();
    assert.equal(await value("aggregate_total_revenue"), 8.110004);
    fetchPage = () =>
      page([
        payment("one", { status: "refunded" }),
        payment("multi", { amountPolicy: "actual_received", creditedAmount: "3.02" }),
      ]);
    await restart.sync();
    assert.equal(await value("aggregate_total_revenue"), 5.02);
    assert.equal(await value("morlane_refunds"), 5.010001);
    assert.equal(await value("aggregate_transaction_count"), 2);
    fetchPage = () => page([payment("multi", { status: "cancelled" })]);
    await restart.sync();
    assert.equal(await value("aggregate_total_revenue"), 2);
    fetchPage = () => {
      throw new Error(config.apiKey);
    };
    await assert.rejects(restart.sync(), /connection failed/);
    assert.equal(await value("aggregate_total_revenue"), 2);
    assert.match((await ask("aggregate_transaction_count")).meta.warnings.join(" "), /Morlane sync failed/);
    assert.ok(!JSON.stringify(await restart.status(true)).includes(config.apiKey));
    await assert.rejects(restart.save(setup, null), /settings changed/);
    fetchPage = (u) => {
      assert.equal(u.searchParams.get("metadataSource"), "0-0");
      return page([payment("one", { status: "refunded" })]);
    };
    await restart.save(
      { ...setup, apiKey: "", revision: initial.revision, onlyTopups: true, syncEnabled: false },
      null,
    );
    assert.equal(await value("aggregate_total_revenue"), 0);
    assert.equal(await value("aggregate_transaction_count"), 0);
    assert.equal((await restart.status()).onlyTopups, true);
    assert.equal(
      (await pool.query("select count(*)::int n from audit_logs where resource_id='morlane'")).rows[0].n,
      2,
    );
  },
);
