import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { inspectDay, noInspection } from "../src/lib/inspection.ts";
import { makeSeries, revenueCalendar } from "../src/lib/panels.ts";

const day = 86400;
const channel = (name, incomplete = false, missingDays = []) => ({ name, incomplete, missingDays });

test("daily breakdown uses the period order, full precision, original totals and one shared day axis", () => {
  const rows = [
    { timestamp: 0, series: "Total", value: 4.003 },
    { timestamp: 0, series: "Manual", value: 4.003 },
    { timestamp: day * 2, series: "Total", value: 6.01 },
    { timestamp: day * 2, series: "Morlane", value: 6.004 },
  ];
  const calendar = revenueCalendar(makeSeries(rows, "Revenue", 2), {
    firstDay: 0,
    lastDay: day * 2,
    channels: [channel("Manual"), channel("Morlane"), channel("Creem")],
  });
  assert.deepEqual(calendar.days, [0, day, day * 2]);
  assert.deepEqual(
    calendar.total.points.map((p) => p.value),
    [8.006, 0, 12.02],
  );
  assert.deepEqual(
    calendar.parts.map((part) => part.name),
    ["Morlane", "Manual", "Creem"],
  );
  const before = calendar.at();
  assert.equal(before.reported, 8.006 + 12.02);
  assert.equal(before.sum, 8.006 + 12.008);
  for (const time of calendar.days) {
    const { parts, reported } = calendar.at(time);
    assert.deepEqual(
      parts.map((p) => [p.name, p.color]),
      before.parts.map((p) => [p.name, p.color]),
    );
    assert.ok(parts.every((p) => !p.unavailable && !p.partial));
    assert.equal(reported, calendar.total.points.find((p) => p.time === time).value);
    for (const part of parts) assert.equal(part.points.find((p) => p.time === time).value, part.value);
  }
  assert.deepEqual(
    calendar.at(0).parts.map((p) => p.value),
    [0, 8.006, 0],
  );
  assert.equal(calendar.at(day).sum, 0);
  assert.equal(calendar.at(day * 2).sum, 12.008);
  assert.equal(calendar.at(day * 2).reported, 12.02);
  assert.equal(calendar.at(undefined), before);
  assert.equal(calendar.at(3 * day), before);
});

test("unavailable and partially reported channels are separate from known zeroes", () => {
  const series = makeSeries(
    [
      { series: "Creem", timestamp: day, value: 20 },
      { series: "Zhupay", timestamp: day, value: 10 },
      { series: "Total", timestamp: day, value: 30 },
    ],
    "Revenue",
  );
  const calendar = revenueCalendar(series, {
    firstDay: 0,
    lastDay: day * 2,
    channels: [
      channel("Sub2API", true),
      channel("Zhupay", true),
      channel("Creem", false, [0, day]),
      channel("Manual"),
    ],
  });
  const read = (name, time) => calendar.at(time).parts.find((part) => part.name === name);
  assert.equal(read("Sub2API").unavailable, true);
  assert.equal(read("Sub2API", day).unavailable, true);
  assert.equal(read("Zhupay").partial, true);
  assert.equal(read("Zhupay", day).value, 10);
  assert.equal(read("Zhupay", 0).unavailable, true);
  assert.deepEqual(read("Zhupay").points, [{ time: day, value: 10 }]);
  assert.equal(read("Creem", 0).unavailable, true);
  assert.equal(read("Creem", day).partial, true);
  assert.equal(read("Creem", day * 2).unavailable, false);
  assert.equal(read("Creem", day * 2).value, 0);
  assert.equal(read("Manual", day).value, 0);
  assert.equal(calendar.at(day).sum, 30);
  assert.equal(calendar.at(day).reported, 30);
});

test("date inspection previews, pins, scrubs, cancels and restores without losing the period", () => {
  let state = noInspection;
  const act = (type, time) => (state = inspectDay(state, { type, time }));
  assert.deepEqual(act("preview", 0), { time: 0, pinned: false });
  assert.deepEqual(act("preview", day), { time: day, pinned: false });
  assert.equal(act("leave"), noInspection);
  const pinned = act("choose", 0);
  assert.equal(act("preview", day), pinned);
  assert.equal(act("leave"), pinned);
  assert.deepEqual(act("navigate", day), { time: day, pinned: true });
  assert.deepEqual(act("pin", day), { time: day, pinned: true });
  state = inspectDay(state, { type: "restore", selection: pinned });
  assert.equal(state, pinned);
  assert.equal(act("choose", 0), noInspection);
  assert.deepEqual(act("navigate", day), { time: day, pinned: false });
  act("choose", day);
  assert.deepEqual(act("choose", day * 2), { time: day * 2, pinned: true });
  assert.equal(act("clear"), noInspection);
});

test(
  "aggregate revenue aligns Shanghai midnight, calendar windows, source gaps and partial FX",
  {
    skip: !process.env.TEST_DATABASE_URL,
  },
  async (t) => {
    const schema = "day_" + randomUUID().replaceAll("-", "");
    const url = new URL(process.env.TEST_DATABASE_URL);
    url.searchParams.set("options", "-c search_path=" + schema + " -c timezone=UTC");
    process.env.DATABASE_URL = url.toString();
    process.env.DATAOCEAN_REPORTING_CURRENCY = "USD";
    process.env.DATAOCEAN_FX_CNY_TO_USD = "0.125";
    delete process.env.DATAOCEAN_FX_BRL_TO_USD;
    process.env.SUB2API_ADMIN_API_KEY = "local-only";
    process.env.SUB2API_CURRENCY = "USD";
    process.env.SUB2API_BASE_URL = "https://example.invalid";
    t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 502 }));
    const { pool, revenuePool, migrateDatabase } = await import("../server/database.js");
    const { queryRevenueMetric } = await import("../server/revenue.js");
    await pool.query("create schema " + schema);
    t.after(async () => {
      await revenuePool.end();
      await pool.query("drop schema " + schema + " cascade");
      await pool.end();
    });
    await migrateDatabase();
    const midnight = "date_trunc('day',now(),'Asia/Shanghai')";
    await pool.query(`
    insert into zhupay_orders(trade_no, endtime, status, money, source, raw)
    values ('before', ${midnight} - interval '1 second', 1, 8, 'test','{}'),
           ('after', ${midnight}, 1, 16, 'test','{}');
    insert into yizhifu_orders(trade_no, endtime, status, money, source, raw)
    values ('yi', ${midnight}, 1, 32, 'test','{}');
    insert into creem_transactions(id,status,amount_paid,currency,source_created_at,source,raw)
    values ('paid','paid',500,'USD',${midnight},'test','{}'),
           ('excluded','paid',1000,'BRL',${midnight},'test','{}'),
           ('partial','paid',300,'BRL',${midnight} - interval '1 second','test','{}');
    insert into manual_revenue_entries(id,channel,amount,currency,received_at)
    values (gen_random_uuid(),'test',3.125,'USD',${midnight}),
           (gen_random_uuid(),'test',6,'USD',${midnight} - interval '6 days'),
           (gen_random_uuid(),'test',7,'USD',${midnight} - interval '6 days 1 second');
  `);
    const ask = (key, timeRange) =>
      queryRevenueMetric({ metric: { key }, query: { timeRange, moneyPrecision: "full" } });
    for (const [range, days] of [
      ["1w", 7],
      ["1m", 30],
      ["all", 365],
    ]) {
      const { rows, meta } = await ask("aggregate_revenue_trend", range);
      const { firstDay, lastDay } = meta.revenueDays;
      assert.equal(lastDay - firstDay, day * (days - 1));
      assert.equal(lastDay % day, 0);
      assert.ok(rows.every((r) => r.timestamp >= firstDay && r.timestamp <= lastDay));
      const calendar = revenueCalendar(makeSeries(rows, "Revenue"), meta.revenueDays);
      assert.equal(calendar.days.length, days);
      assert.equal(calendar.at().reported, days === 7 ? 21.125 : 28.125);
      assert.equal(calendar.at(lastDay).reported, 14.125);
      assert.equal(calendar.at(lastDay - day).reported, 1);
      assert.equal(calendar.at(lastDay - 2 * day).reported, 0);
      assert.equal(calendar.at(lastDay).parts.find((p) => p.name === "Sub2API").unavailable, true);
      assert.equal(calendar.at(lastDay).parts.find((p) => p.name === "Creem").partial, true);
      assert.equal(calendar.at(lastDay - day).parts.find((p) => p.name === "Creem").unavailable, true);
      assert.equal(calendar.at(lastDay - day * 2).parts.find((p) => p.name === "Creem").unavailable, false);
    }
    assert.equal((await ask("aggregate_today_revenue", "1w")).rows[0].value, 14.125);
  },
);
