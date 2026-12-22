import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

// Opt in with a disposable PostgreSQL database. Never use the app's default URL.
test("daily snapshot migration, live reconciliation and login under load", {
  skip: !process.env.TEST_DATABASE_URL,
}, async (t) => {
  const schema = "test_" + randomUUID().replaceAll("-", "");
  const url = new URL(process.env.TEST_DATABASE_URL);
  url.searchParams.set("options", "-c search_path=" + schema);
  process.env.DATABASE_URL = url.toString();
  process.env.PG_POOL_SIZE = "10";
  process.env.DATAOCEAN_REPORTING_CURRENCY = "CNY";
  delete process.env.SUB2API_ADMIN_API_KEY;
  const { pool, revenuePool, migrateDatabase } = await import("../server/database.js");
  const { getYizhifuSnapshotAdjustmentRows } = await import("../server/yizhifu.js");
  const { createUser, loginUser } = await import("../server/store.js");
  const { queryRevenueMetric } = await import("../server/revenue.js");

  await pool.query(`create schema ${schema}`);
  t.after(async () => {
    await revenuePool.end();
    await pool.query(`drop schema ${schema} cascade`);
    await pool.end();
  });
  for (const db of [pool, revenuePool]) {
    assert.equal((await db.query("select current_schema() as name")).rows[0].name, schema);
  }

  // Pre-existing snapshots straddle midnight in Shanghai. The next day's
  // retrospective amount and the same day's order count win independently.
  await pool.query(`
    create table yizhifu_merchant_snapshots (
      captured_at timestamptz not null, order_money_today numeric, order_num_today integer,
      order_money_lastday numeric, order_num_lastday integer
    );
    insert into yizhifu_merchant_snapshots values
      ('2025-01-01 15:59Z', 12, 4, null, null),
      ('2025-01-01 16:00Z', 2, 1, 15, 3);
  `);
  await migrateDatabase();
  await migrateDatabase();
  const read = async (start) => (await getYizhifuSnapshotAdjustmentRows({ start }))
    .map(({ day, money, orders }) => [day, Number(money), orders]);
  assert.deepEqual(await read(), [["2025-01-01", 15, 4], ["2025-01-02", 2, 1]]);
  await pool.query(`
    insert into yizhifu_merchant_snapshots values
      ('2025-01-01 16:15Z', 5, 2, 16, 2),
      ('2025-01-01 16:16Z', 1, 3, null, null);
    insert into yizhifu_orders (trade_no, endtime, status, money, source, raw)
    values ('test', '2025-01-01 15:59Z', 1, 7, 'test', '{}');
  `);
  assert.deepEqual(await read(), [["2025-01-01", 9, 3], ["2025-01-02", 5, 3]]);
  assert.deepEqual(await read(new Date("2025-01-01T16:00Z")), [["2025-01-02", 5, 3]]);
  await pool.query("update yizhifu_orders set money=16 where trade_no='test'");
  assert.deepEqual(await read(), [["2025-01-02", 5, 3]]);

  const credentials = { email: "test@example.invalid", password: randomUUID() };
  const { user } = await createUser(credentials);
  const clients = await Promise.all(Array.from({ length: revenuePool.options.max }, () => revenuePool.connect()));
  try {
    assert.equal((await loginUser(credentials)).user.id, user.id);
  } finally {
    clients.forEach((client) => client.release());
  }

  let totals = 0;
  const original = revenuePool.query.bind(revenuePool);
  t.mock.method(revenuePool, "query", (sql, ...args) => {
    if (sql.includes("from zhupay_orders")) totals++;
    return original(sql, ...args);
  });
  const results = await Promise.all(["total_revenue", "transaction_count", "customer_count", "today_revenue"]
    .map((suffix) => queryRevenueMetric({ metric: { key: "aggregate_" + suffix }, query: {} })));
  assert.equal(totals, 1);
  assert.deepEqual(results.slice(0, 3).map((result) => result.rows[0].value), [21, 4, 0]);

  process.env.SUB2API_ADMIN_API_KEY = "test-only";
  process.env.SUB2API_CURRENCY = "CNY";
  const upstream = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 502 }));
  const count = await queryRevenueMetric({ metric: { key: "aggregate_customer_count" }, query: {} });
  assert.equal(upstream.mock.callCount(), 0);
  assert.deepEqual(count.meta.warnings, []);
  const revenue = await queryRevenueMetric({ metric: { key: "aggregate_total_revenue" }, query: {} });
  assert.equal(revenue.rows[0].value, 21);
  assert.match(revenue.meta.warnings[0], /Sub2API/);
});
