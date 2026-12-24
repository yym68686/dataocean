import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID, sign, verify } from "node:crypto";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { connectorVault } from "../server/connectorVault.js";
import {
  normalizeHanfuPayOrder,
  parseHanfuPayKeys,
  readHanfuPayPage,
  verifyMerchant,
} from "../server/hanfupay-api.js";

const merchant = generateKeyPairSync("rsa", { modulusLength: 2048 });
const platform = generateKeyPairSync("rsa", { modulusLength: 2048 });
const input = {
  pid: "12345",
  merchantPrivateKey: merchant.privateKey.export({ type: "pkcs8", format: "pem" }).replaceAll("\n", ""),
  platformPublicKey: platform.publicKey.export({ type: "spki", format: "der" }).toString("base64"),
  syncEnabled: true,
};
const now = () => String(Math.floor(Date.now() / 1000));
function signed(fields) {
  const payload = { code: 0, timestamp: now(), ...fields };
  const data = Object.keys(payload)
    .filter((k) => k !== "data")
    .sort()
    .map((k) => k + "=" + payload[k])
    .join("&");
  return {
    ...payload,
    sign_type: "RSA",
    sign: sign("RSA-SHA256", Buffer.from(data), platform.privateKey).toString("base64"),
  };
}
function order(n, fields = {}) {
  return {
    trade_no: String(20260101000000000n + BigInt(n)),
    pid: input.pid,
    money: "13.54",
    status: 1,
    type: "alipay",
    endtime: "2024-03-01 00:01:00",
    ...fields,
  };
}

test("HanfuPay V2 uses signed read-only merchant requests and fails closed", async (t) => {
  const config = { ...parseHanfuPayKeys(input), pid: input.pid };
  const info = { pid: input.pid, status: 1 };
  let body = signed(info);
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const fields = Object.fromEntries(init.body);
    const text = (url.endsWith("/orders") ? "limit=50&offset=0&" : "") + "pid=12345&timestamp=" + fields.timestamp;
    calls.push([
      url,
      init.method,
      init.redirect,
      fields.sign_type,
      verify("RSA-SHA256", Buffer.from(text), merchant.publicKey, Buffer.from(fields.sign, "base64")),
    ]);
    return Response.json(body);
  });
  await verifyMerchant(config);
  body = signed({ data: [order(1)] });
  assert.equal((await readHanfuPayPage(config, 0))[0].trade_no, "20260101000000001");
  assert.deepEqual(
    calls,
    ["info", "orders"].map((path) => ["https://hanfupay.com/api/merchant/" + path, "POST", "error", "RSA", true]),
  );
  for (const [invalid, error] of [
    [{ ...info, code: 0 }, /signature/],
    [{ ...signed(info), pid: "54321" }, /signature/],
    [signed({ ...info, pid: "54321" }), /mismatch/],
    [signed({ ...info, timestamp: "1700000000" }), /Expired/],
    [signed({ ...info, status: 0 }), /active/],
    [{ code: -1, msg: "sensitive data" }, /rejected/],
  ]) {
    body = invalid;
    await assert.rejects(verifyMerchant(config), error);
  }
  body = signed({ data: [order(1, { pid: "999" })] });
  await assert.rejects(readHanfuPayPage(config, 0), /mismatch/);
  body = signed({});
  await assert.rejects(readHanfuPayPage(config, 0), /order list/);
  assert.throws(() => parseHanfuPayKeys({ ...input, merchantPrivateKey: "bad" }), /private key/);
  assert.throws(() => parseHanfuPayKeys({ ...input, platformPublicKey: input.merchantPrivateKey }), /public key/);
});

test("HanfuPay V1 reads orders only, keeps credentials out of URLs by default and redacts upstream errors", async (t) => {
  const merchantKey = "K".repeat(32);
  const cfg = { pid: input.pid, ...parseHanfuPayKeys({ merchantKey }, "md5") };
  const calls = [];
  let body = { code: "1", data: [order(1, { type: "wxpay", buyer: "private", refundmoney: "1.30" })] };
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push({ url, init });
    if (!body) throw new Error("network failure " + url);
    return Response.json(body);
  });
  const [row] = await readHanfuPayPage(cfg, 0);
  assert.equal(row.channel, "wxpay");
  assert.equal(row.refunded_cents, 130);
  assert.ok(!Object.hasOwn(row, "buyer"));
  assert.equal(calls[0].url, "https://hanfupay.com/api.php?act=orders&limit=50&page=1&offset=0");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.redirect, "error");
  assert.equal(calls[0].init.cache, "no-store");
  assert.deepEqual(Object.fromEntries(calls[0].init.body), { pid: input.pid, key: merchantKey });
  body = { code: 0, msg: merchantKey };
  await assert.rejects(readHanfuPayPage(cfg, 0), { message: "HanfuPay rejected the V1 form request" });
  assert.equal(calls.length, 2);
  assert.ok(calls.every((c) => !c.url.includes(merchantKey)));
  body = { code: 1, data: [], pid: "999" };
  await assert.rejects(readHanfuPayPage(cfg, 0), /mismatch/);
  body = { code: 1, data: [order(2, { pid: "999" })] };
  await assert.rejects(readHanfuPayPage(cfg, 0), /mismatch/);
  body = { code: 1, data: [order(2, { status: 2 })] };
  const compat = { ...cfg, authMode: "md5-query" };
  assert.equal((await readHanfuPayPage(compat, 50))[0].refunded_cents, 1354);
  const call = calls.at(-1);
  const endpoint = new URL(call.url);
  assert.equal(call.init.method, "GET");
  assert.equal(call.init.body, undefined);
  assert.equal(call.init.redirect, "error");
  assert.equal(endpoint.origin + endpoint.pathname, "https://hanfupay.com/api.php");
  assert.deepEqual(Object.fromEntries(endpoint.searchParams), {
    act: "orders",
    limit: "50",
    page: "2",
    offset: "50",
    pid: input.pid,
    key: merchantKey,
  });
  body = null;
  await assert.rejects(readHanfuPayPage(compat, 0), { message: "HanfuPay connection failed" });
  await assert.rejects(readHanfuPayPage(compat, 2), /offset/);
  assert.throws(() => parseHanfuPayKeys({ merchantKey: "bad" }, "md5"), /V1 merchant key/);
  assert.throws(() => parseHanfuPayKeys({ merchantKey }, "invalid"), /authorization/);
});

test("V1 offset-only order lists return the remaining 16 of 66 orders without gaps", async (t) => {
  const config = { pid: input.pid, ...parseHanfuPayKeys({ merchantKey: "Q".repeat(32) }, "md5-query") };
  const rows = Array.from({ length: 66 }, (_, i) => order(i + 1));
  const positions = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    const params = new URL(url).searchParams;
    const offset = Number(params.get("offset"));
    positions.push([params.get("page"), offset]);
    return Response.json({ code: 1, data: rows.slice(offset, offset + Number(params.get("limit"))) });
  });
  const first = await readHanfuPayPage(config, 0);
  const second = await readHanfuPayPage(config, 50);
  assert.deepEqual(positions, [["1", 0], ["2", 50]]);
  assert.deepEqual([first.length, second.length], [50, 16]);
  assert.deepEqual([...first, ...second].map((r) => r.trade_no), rows.map((r) => r.trade_no));
});

test("HanfuPay validates cents and Shanghai dates, strips unrelated fields and handles refunds", () => {
  const parse = (fields) => normalizeHanfuPayOrder(order(1, fields), input.pid);
  assert.deepEqual(parse({ buyer: "private", clientip: "test", refundmoney: "1.03" }), {
    channel: "alipay",
    trade_no: "20260101000000001",
    amount_cents: 1354,
    refunded_cents: 103,
    status: 1,
    paid_at: "2024-02-29T16:01:00.000Z",
  });
  assert.equal(parse({ money: "0.29" }).amount_cents, 29);
  assert.equal(parse({ status: "2", refundmoney: "" }).refunded_cents, 1354);
  for (const status of [0, 3, 4]) assert.equal(parse({ status, endtime: "" }).paid_at, null);
  assert.equal(parse({ type: 77 }).channel, "payment");
  assert.equal(parse({ status: 2, endtime: null }).paid_at, null);
  for (const fields of [
    { money: "1.123" },
    { money: "-2" },
    { status: 5 },
    { refundmoney: "13.55" },
    { endtime: "" },
    { endtime: "2025-02-30 00:12:30" },
    { currency: "USD" },
    { trade_no: "" },
  ]) {
    assert.throws(() => parse(fields), /Invalid HanfuPay/);
  }
});

test("connector encryption survives a restart and rejects changed ciphertext or merchant", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "hanfu-vault-"));
  t.after(() => rm(dir, { recursive: true }));
  const vault = connectorVault(dir);
  assert.equal(await vault.state(), "uninitialized");
  const [a, b] = await Promise.all([vault.seal("a", input), vault.seal("a", input)]);
  assert.equal((await stat(join(dir, "connectors.key"))).mode & 0o777, 0o600);
  assert.equal(await vault.state(), "ready");
  assert.ok(!a.includes(input.merchantPrivateKey));
  assert.notDeepEqual(a, b);
  assert.deepEqual(await connectorVault(dir).open("a", a), input);
  await assert.rejects(vault.open("b", a));
  b[b.length - 1] ^= 1;
  await assert.rejects(vault.open("a", b));
});

test("a mounted read-only server key works across deployments and an invalid one is never overwritten", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "hanfu-mounted-"));
  t.after(() => rm(dir, { recursive: true }));
  const path = join(dir, "connectors.key");
  await writeFile(path, "invalid", { mode: 0o600 });
  assert.equal(await connectorVault(dir).state(), "unavailable");
  await assert.rejects(connectorVault(dir).seal("a", input), /Invalid connector key/);
  await rm(path);
  await writeFile(path, Buffer.alloc(32, 7).toString("base64") + "\n", { mode: 0o400 });
  assert.equal(await connectorVault(dir).state(), "ready");
  const sealed = await connectorVault(dir).seal("a", input);
  assert.deepEqual(await connectorVault(dir).open("a", sealed), input);
  assert.equal((await stat(path)).mode & 0o777, 0o400);
});

test(
  "saved merchant, repeated imports, partial and full refunds reconcile to the dashboard",
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const schema = "test_" + randomUUID().replaceAll("-", "");
    const url = new URL(process.env.TEST_DATABASE_URL);
    url.searchParams.set("options", "-c search_path=" + schema);
    process.env.DATABASE_URL = url.toString();
    process.env.DATAOCEAN_REPORTING_CURRENCY = "USD";
    process.env.DATAOCEAN_FX_CNY_TO_USD = "0.125";
    delete process.env.SUB2API_ADMIN_API_KEY;
    const { pool, revenuePool, migrateDatabase } = await import("../server/database.js");
    const { createHanfuPayConnector } = await import("../server/hanfupay.js");
    const { queryRevenueMetric, queryHanfuPayMetric } = await import("../server/revenue.js");
    const { defaultAppState } = await import("../server/defaultState.js");
    const dir = await mkdtemp(join(tmpdir(), "hanfu-import-"));
    await pool.query("create schema " + schema);
    t.after(async () => {
      if (revenuePool !== pool) await revenuePool.end();
      await pool.query("drop schema " + schema + " cascade");
      await pool.end();
      await rm(dir, { recursive: true });
    });
    await migrateDatabase();
    const legacy = structuredClone(defaultAppState);
    legacy.dataSources = legacy.dataSources.filter((s) => s.kind !== "hanfupay");
    legacy.metrics = legacy.metrics.filter((m) => m.dataSourceId !== "hanfupay-payments");
    legacy.dashboards = legacy.dashboards.filter((d) => d.dataSourceId !== "hanfupay-payments");
    legacy.metrics.find((m) => m.key === "aggregate_revenue_entries").description =
      "Latest revenue entries from Zhupay, Creem, manual income, and Sub2API earnings channels.";
    const legacyBoard = legacy.dashboards.find((d) => d.id === legacy.activeDashboardId);
    legacyBoard.panels.find((p) => p.query.metric === "aggregate_revenue_trend").description =
      "Daily Zhupay, Creem, Manual, Sub2API, and normalized total revenue.";
    legacyBoard.panels.find((p) => p.query.metric === "aggregate_revenue_entries").description =
      "Custom description";
    await pool.query("update app_state set value = $1 where key = 'main'", [legacy]);
    await migrateDatabase();
    await migrateDatabase();
    const { value: upgraded } = (await pool.query("select value from app_state where key = 'main'")).rows[0];
    assert.equal(upgraded.dataSources.filter((s) => s.kind === "hanfupay").length, 1);
    assert.equal(upgraded.dashboards.filter((d) => d.dataSourceId === "hanfupay-payments").length, 1);
    assert.equal(upgraded.metrics.filter((m) => m.dataSourceId === "hanfupay-payments").length, 6);
    assert.equal(upgraded.activeDashboardId, legacy.activeDashboardId);
    const panels = upgraded.dashboards.find((d) => d.id === upgraded.activeDashboardId).panels;
    assert.match(upgraded.metrics.find((m) => m.key === "aggregate_revenue_entries").description, /all connected/);
    assert.match(panels.find((p) => p.query.metric === "aggregate_revenue_trend").description, /Daily provider/);
    assert.equal(
      panels.find((p) => p.query.metric === "aggregate_revenue_entries").description,
      "Custom description",
    );
    const endtime = new Date(Date.now() - 1000).toISOString();
    const rows = [
      order(1, { endtime, money: "100" }),
      order(2, { endtime, money: "50", type: "wxpay", refundmoney: "10.00" }),
      order(1, { endtime, money: "100" }),
      order(3, { endtime, money: "7", status: 2 }),
      ...Array.from({ length: 204 }, (_, n) => order(n + 4, { status: [0, 3, 4][n % 3], endtime: "" })),
      order(208, { endtime, money: "4.00" }),
    ];
    let fail = false;
    const offsets = [];
    const pages = [];
    let repeatPageSize = 0;
    const v1Key = "Z".repeat(32);
    t.mock.method(globalThis, "fetch", async (url, init) => {
      if (url.startsWith("https://hanfupay.com/api.php?")) {
        const params = new URL(url).searchParams;
        const fields = init.body || params;
        const page = Number(params.get("page"));
        pages.push([params.get("act"), page, init.method]);
        if (fail || fields.get("key") !== v1Key || fields.get("pid") !== input.pid)
          return Response.json({ code: -1, msg: v1Key });
        // The live compatibility endpoint ignores page. Also exercise
        // page-only servers and the previous repeated-page failure.
        const offset = init.body ? 50 * (page - 1) : Number(params.get("offset"));
        if (repeatPageSize && page > 1) return Response.json({ code: 1, data: rows.slice(0, repeatPageSize) });
        return Response.json({ code: 1, data: rows.slice(offset, offset + 50) });
      }
      const pid = init.body.get("pid");
      if (url.endsWith("/info"))
        return Response.json(signed({ pid, status: 1, order_money_today: "9999.00", money: "700.00" }));
      if (fail) return Response.json({ code: -1, msg: "sensitive data" });
      const offset = Number(init.body.get("offset"));
      offsets.push(offset);
      return Response.json(
        signed({
          data: pid === input.pid ? rows.slice(offset, offset + 50) : [order(1, { pid, endtime, money: "8" })],
        }),
      );
    });
    const client = createHanfuPayConnector(connectorVault(dir));
    const ask = async (key, moneyPrecision) => {
      const handler = key.startsWith("hanfupay_") ? queryHanfuPayMetric : queryRevenueMetric;
      const metric = defaultAppState.metrics.find((item) => item.key === key);
      const dataSource = defaultAppState.dataSources.find((item) => item.id === metric.dataSourceId);
      return handler({ dataSource, metric, query: { timeRange: "1m", moneyPrecision } });
    };
    const value = async (key) => (await ask(key)).rows[0]?.value;
    assert.equal((await client.status()).configured, false);
    await client.check(input);
    assert.equal(await value("aggregate_total_revenue"), undefined);
    assert.deepEqual(await client.save(input, null), { ok: true, syncedOrders: 199, moreHistory: true });
    assert.deepEqual(offsets.splice(0), [0, 0, 50, 100, 150]);
    assert.equal((await client.status()).historyPending, true);
    assert.match((await ask("aggregate_total_revenue")).meta.warnings.join(","), /history/);
    assert.equal(await value("aggregate_total_revenue"), 17.5);
    const restarted = createHanfuPayConnector(connectorVault(dir));
    await Promise.all([restarted.sync(), restarted.sync(true), restarted.sync()]);
    assert.deepEqual(offsets.splice(0), [0, 200]);
    const info = await restarted.status(true);
    assert.equal(info.historyPending, false);
    assert.equal(info.netCny, 144);
    assert.equal(info.authMode, "rsa");
    assert.equal(info.paidOrders, 3);
    assert.equal(info.pid, input.pid);
    assert.equal((await restarted.status(false)).pid, undefined);
    assert.equal((await restarted.status(false)).keyStorage, undefined);
    assert.equal((await restarted.status(true)).keyStorage, "ready");
    assert.equal(await value("hanfupay_total_revenue"), 144);
    assert.equal(await value("hanfupay_today_revenue"), 144);
    assert.equal(await value("hanfupay_total_orders"), 3);
    assert.equal(await value("hanfupay_refunds"), 17);
    assert.equal(await value("hanfupay_revenue_trend"), 144);
    assert.equal((await ask("hanfupay_recent_orders")).rows.length, 4);
    assert.equal(await value("aggregate_total_revenue"), 18);
    assert.equal(await value("aggregate_today_revenue"), 18);
    assert.equal(await value("aggregate_transaction_count"), 3);
    assert.equal(await value("aggregate_customer_count"), 0);
    const trend = (await ask("aggregate_revenue_trend")).rows;
    assert.deepEqual(
      trend.map((r) => [r.series, r.value]),
      [
        ["HanfuPay", 18],
        ["Total", 18],
      ],
    );
    const entries = (await ask("aggregate_revenue_entries")).rows;
    assert.equal(entries.length, 3);
    assert.equal(entries.find((r) => r.channel === "wxpay").normalized_value, 5);
    assert.equal(
      entries.every((r) => r.provider === "HanfuPay" && r.currency === "CNY"),
      true,
    );
    assert.equal(JSON.stringify(info).includes("PRIVATE KEY"), false);
    const {
      rows: [saved],
    } = await pool.query("select sealed_keys from hanfupay_settings");
    assert.ok(!saved.sealed_keys.includes(input.merchantPrivateKey));
    await assert.rejects(restarted.save(input, null), { status: 409 });
    const edit = { pid: info.pid, revision: info.revision, syncEnabled: false };
    await assert.rejects(restarted.save({ ...edit, pid: "999" }, null), /both/);
    fail = true;
    await assert.rejects(restarted.save(edit, null), /rejected/);
    assert.equal((await restarted.status()).scheduler.enabled, true);
    await assert.rejects(restarted.sync(), /rejected/);
    assert.equal(await value("aggregate_total_revenue"), 18);
    assert.match((await ask("aggregate_transaction_count")).meta.warnings.join(","), /HanfuPay sync failed/);
    assert.doesNotMatch(JSON.stringify(await restarted.status()), /sensitive/);
    fail = false;
    rows[0].status = 2;
    rows[2].status = 2;
    await restarted.sync();
    assert.equal(await value("aggregate_total_revenue"), 5.5);
    assert.equal(await value("aggregate_transaction_count"), 2);
    assert.equal((await restarted.status()).scheduler.lastError, null);
    delete process.env.DATAOCEAN_FX_CNY_TO_USD;
    assert.equal(await value("aggregate_total_revenue"), 0);
    assert.match((await ask("aggregate_total_revenue")).meta.warnings.join(","), /HanfuPay/);
    assert.equal((await ask("aggregate_revenue_entries")).rows[0].normalized_value, undefined);
    assert.deepEqual((await ask("aggregate_transaction_count")).meta.warnings, []);
    process.env.DATAOCEAN_REPORTING_CURRENCY = "CNY";
    await restarted.save(edit, null);
    assert.equal((await restarted.status()).scheduler.enabled, false);
    assert.equal(await restarted.sync(true), undefined);
    assert.equal(await value("aggregate_total_revenue"), 44);
    const revision = (await restarted.status(true)).revision;
    await restarted.save({ ...input, revision, pid: "888" }, null);
    assert.equal(await value("aggregate_total_revenue"), 8);
    assert.equal(await value("aggregate_transaction_count"), 1);
    assert.equal((await ask("aggregate_revenue_entries")).rows.length, 1);
    assert.equal(
      (await pool.query("select count(*)::int n from audit_logs where resource_id='hanfupay'")).rows[0].n,
      3,
    );
    const v1 = {
      pid: input.pid,
      authMode: "md5",
      merchantKey: v1Key,
      syncEnabled: true,
      revision: (await restarted.status(true)).revision,
    };
    assert.deepEqual(await restarted.check(v1), { ok: true, firstPageCount: 50 });
    assert.equal(await value("aggregate_total_revenue"), 8);
    assert.equal((await restarted.save(v1, null)).moreHistory, true);
    const next = createHanfuPayConnector(connectorVault(dir));
    await next.sync(true);
    assert.deepEqual(
      pages.splice(0),
      [1, 1, 2, 3, 4, 1, 5].map((n) => ["orders", n, "POST"]),
    );
    const v1Info = await next.status(true);
    assert.equal(v1Info.authMode, "md5");
    assert.equal(v1Info.netCny, 44);
    assert.equal(v1Info.paidOrders, 2);
    assert.equal(v1Info.historyPending, false);
    assert.equal(await value("aggregate_total_revenue"), 44);
    assert.equal(await value("aggregate_transaction_count"), 2);
    assert.equal(await value("hanfupay_refunds"), 117);
    assert.ok(!JSON.stringify(v1Info).includes(v1Key));
    const stored = await pool.query("select sealed_keys,auth_mode from hanfupay_settings");
    assert.equal(stored.rows[0].auth_mode, "md5");
    assert.ok(!stored.rows[0].sealed_keys.includes(v1Key));
    const reuse = { ...v1, merchantKey: "", revision: v1Info.revision };
    await next.check(reuse);
    await assert.rejects(next.check({ ...reuse, pid: "999" }), /Enter the HanfuPay/);
    await assert.rejects(next.check({ ...reuse, authMode: "rsa" }), /both/);
    await assert.rejects(next.check({ ...reuse, authMode: "md5-query" }), /Enter the HanfuPay/);
    await assert.rejects(next.check({ ...reuse, authMode: "other" }), /authorization/);
    fail = true;
    await assert.rejects(next.sync(), /V1 form request/);
    assert.ok(!JSON.stringify(await next.status(true)).includes(v1Key));
    assert.equal(await value("aggregate_total_revenue"), 44);
    fail = false;
    const query = { ...v1, revision: v1Info.revision, authMode: "md5-query" };
    for (const size of [50, 16]) {
      repeatPageSize = size;
      await assert.rejects(next.save(query, null), /pagination stalled/);
      assert.equal((await next.status(true)).revision, v1Info.revision);
      assert.equal(await value("aggregate_total_revenue"), 44);
    }
    repeatPageSize = 0;
    await next.save(query, null);
    await next.sync(true);
    assert.equal((await next.status(true)).authMode, "md5-query");
    assert.equal(await value("aggregate_total_revenue"), 44);
    assert.deepEqual(pages.at(-1), ["orders", 5, "GET"]);
    assert.ok(pages.every(([act]) => act === "orders"));

    await t.test("display currency conversion preserves HanfuPay cents across summaries, trends and entries", async () => {
      const rate = 0.146172;
      process.env.DATAOCEAN_FX_CNY_TO_USD = String(rate);
      process.env.DATAOCEAN_REPORTING_CURRENCY = "USD";
      const cnyCents = (usd) => Math.round((usd / rate) * 100);
      for (const key of ["aggregate_total_revenue", "aggregate_today_revenue"]) {
        // Simultaneous requests may share the same underlying calculation.
        const [legacy, display] = await Promise.all([ask(key), ask(key, "full")]);
        assert.equal(legacy.rows[0].value, 6.43);
        assert.equal(cnyCents(display.rows[0].value), 4400);
      }
      const series = (await ask("aggregate_revenue_trend", "full")).rows;
      assert.deepEqual(series.map((r) => [r.series, cnyCents(r.value)]), [["HanfuPay", 4400], ["Total", 4400]]);
      const detail = (await ask("aggregate_revenue_entries", "full")).rows;
      assert.equal(detail.length, 2);
      for (const row of detail) assert.equal(cnyCents(row.normalized_value), row.amount * 100);
      assert.deepEqual((await ask("aggregate_revenue_entries")).rows.map(r => r.normalized_value).sort(), [0.58, 5.85]);
      delete process.env.DATAOCEAN_FX_CNY_TO_USD;
      assert.equal((await ask("aggregate_revenue_entries", "full")).rows[0].normalized_value, undefined);
    });
  },
);
