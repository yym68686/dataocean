import { morlaneDaily, morlaneOrders, morlaneTotals, morlaneWarnings } from "./morlane.js";
import { revenuePool } from "./database.js";
import { singleFlight } from "./singleFlight.js";
import { getFxRate, getReportingCurrency, normalizeCurrency, roundMoney } from "./currency.js";
import {
  getSub2ApiAggregateProfitRows,
  getSub2ApiConfig,
  getSub2ApiRevenueEntryRows,
  getSub2ApiSummary,
} from "./sub2api.js";
import { getYizhifuDay, getYizhifuSchedulerStatus, getYizhifuSnapshotAdjustmentRows } from "./yizhifu.js";
import { getZhupaySchedulerStatus } from "./zhupay.js";
import { hanfuPayDaily, hanfuPayOrders, hanfuPayTotals, hanfuPayWarnings } from "./hanfupay.js";

export async function queryRevenueMetric({ dataSource, metric, query }) {
  // The dashboard may convert the result again or sum daily amounts.
  // Round only on display there. Existing API clients and thresholds keep cents.
  const money = query?.moneyPrecision === "full" ? (amount) => amount : roundMoney;
  if (metric.key === "aggregate_revenue_trend") {
    return createAggregateRevenueTrendResult({ dataSource, metric, timeRange: query.timeRange, money });
  }
  if (metric.key === "aggregate_revenue_entries") {
    return createAggregateRevenueEntriesResult({ dataSource, metric, timeRange: query.timeRange, money });
  }

  return createAggregateKpiResult({ dataSource, metric, money });
}

async function createAggregateKpiResult({ dataSource, metric, money }) {
  const reportingCurrency = getReportingCurrency();
  const isCount = metric.key === "aggregate_transaction_count" || metric.key === "aggregate_customer_count";
  const totals = isCount ? await getLocalTotals(reportingCurrency) : await getRevenueTotals(reportingCurrency);
  const rows = [];
  let value = 0;

  switch (metric.key) {
    case "aggregate_today_revenue":
      value = totals.todayRevenue;
      break;
    case "aggregate_total_revenue":
      value = totals.totalRevenue;
      break;
    case "aggregate_transaction_count":
      value = totals.transactionCount;
      break;
    case "aggregate_customer_count":
      value = totals.customerCount;
      break;
    default:
      value = 0;
  }

  if (totals.hasAnyData) {
    rows.push({
      timestamp: Math.floor(Date.now() / 1000),
      value: isCount ? value : money(value),
    });
  }

  return {
    columns: [
      { key: "timestamp", label: "Time", type: "time" },
      { key: "value", label: metric.name, type: "number", format: metric.format, unit: metric.unit },
    ],
    rows,
    meta: createMeta({ dataSource, metric, warnings: !isCount ? totals.warnings :
      metric.key === "aggregate_transaction_count" ? totals.countWarnings : [] }),
  };
}

async function createAggregateRevenueTrendResult({ dataSource, metric, timeRange, money }) {
  const reportingCurrency = getReportingCurrency();
  const { start, stepSeconds } = getDailyRangeWindow(timeRange);
  const warnings = [];
  const seriesBuckets = new Map();
  const totalBuckets = new Map();

  const zhupayRate = getFxRate("CNY", reportingCurrency);
  if (zhupayRate === null) {
    warnings.push(`Missing DATAOCEAN_FX_CNY_TO_${reportingCurrency}; Zhupay is excluded from aggregate total.`);
  } else {
    const zhupay = await revenuePool.query(
      `
        select coalesce(endtime, addtime, updated_at) as paid_at, money
        from zhupay_orders
        where status = 1 and coalesce(endtime, addtime, updated_at) >= $1
        order by paid_at asc
      `,
      [start.toISOString()],
    );
    addRowsToBuckets({
      rows: zhupay.rows,
      seriesName: "Zhupay",
      stepSeconds,
      rate: zhupayRate,
      seriesBuckets,
      totalBuckets,
    });
  }

  const yizhifuRate = getFxRate("CNY", reportingCurrency);
  if (yizhifuRate === null) {
    warnings.push(`Missing DATAOCEAN_FX_CNY_TO_${reportingCurrency}; Yizhifu is excluded from aggregate total.`);
  } else {
    const yizhifu = await revenuePool.query(
      `
        select coalesce(endtime, addtime, updated_at) as paid_at, money
        from yizhifu_orders
        where status = 1 and coalesce(endtime, addtime, updated_at) >= $1
        order by paid_at asc
      `,
      [start.toISOString()],
    );
    const yizhifuSnapshotAdjustments = await getYizhifuSnapshotAdjustmentRows({ start });
    addRowsToBuckets({
      rows: [...yizhifu.rows, ...yizhifuSnapshotAdjustments],
      seriesName: "Yizhifu",
      stepSeconds,
      rate: yizhifuRate,
      seriesBuckets,
      totalBuckets,
    });
  }

  const hanfu = await hanfuPayTotals();
  if (hanfu) {
    warnings.push(...hanfuPayWarnings(hanfu));
    const rate = getFxRate("CNY", reportingCurrency);
    if (rate === null) {
      warnings.push(`Missing DATAOCEAN_FX_CNY_TO_${reportingCurrency}; HanfuPay is excluded from aggregate total.`);
    } else {
      addRowsToBuckets({ rows: await hanfuPayDaily(start), seriesName: "HanfuPay",
        stepSeconds, rate, seriesBuckets, totalBuckets });
    }
  }

  const morlane = await morlaneTotals();
  if (morlane) {
    warnings.push(...morlaneWarnings(morlane));
    const rate = getFxRate("USD", reportingCurrency);
    if (rate === null) warnings.push(`Missing DATAOCEAN_FX_USD_TO_${reportingCurrency}; Morlane is excluded from aggregate total.`);
    else addRowsToBuckets({ rows: await morlaneDaily(start), seriesName: "Morlane",
      stepSeconds, rate, seriesBuckets, totalBuckets });
  }

  const creem = await revenuePool.query(
    `
      select source_created_at as paid_at,
             currency,
             case
               when status in ('refunded', 'chargeback') then 0
               else greatest(coalesce(amount_paid, amount, 0) - coalesce(refunded_amount, 0), 0) / 100.0
             end as money
      from creem_transactions
      where status in ('paid', 'partially_refunded', 'refunded', 'chargeback')
        and source_created_at >= $1
      order by paid_at asc
    `,
    [start.toISOString()],
  );

  for (const currency of new Set(creem.rows.map((row) => String(row.currency || reportingCurrency).toUpperCase()))) {
    const rate = getFxRate(currency, reportingCurrency);
    const rows = creem.rows.filter((row) => String(row.currency || reportingCurrency).toUpperCase() === currency);

    if (rate === null) {
      warnings.push(`Missing DATAOCEAN_FX_${currency}_TO_${reportingCurrency}; Creem ${currency} rows are excluded from aggregate total.`);
      continue;
    }

    addRowsToBuckets({
      rows,
      seriesName: "Creem",
      stepSeconds,
      rate,
      seriesBuckets,
      totalBuckets,
    });
  }

  const manual = await revenuePool.query(
    `
      select received_at as paid_at, currency, amount as money
      from manual_revenue_entries
      where received_at >= $1
      order by paid_at asc
    `,
    [start.toISOString()],
  );

  for (const currency of new Set(manual.rows.map((row) => normalizeCurrency(row.currency || reportingCurrency)))) {
    const rate = getFxRate(currency, reportingCurrency);
    const rows = manual.rows.filter((row) => normalizeCurrency(row.currency || reportingCurrency) === currency);

    if (rate === null) {
      warnings.push(`Missing DATAOCEAN_FX_${currency}_TO_${reportingCurrency}; manual ${currency} rows are excluded from aggregate total.`);
      continue;
    }

    addRowsToBuckets({
      rows,
      seriesName: "Manual",
      stepSeconds,
      rate,
      seriesBuckets,
      totalBuckets,
    });
  }

  const sub2apiConfig = getSub2ApiConfig();
  if (sub2apiConfig.configured) {
    if (sub2apiConfig.currency === reportingCurrency) {
      try {
        const sub2apiRows = await getSub2ApiAggregateProfitRows({ timeRange });
        for (const row of sub2apiRows) {
          const key = `Sub2API:${row.timestamp}`;
          seriesBuckets.set(key, {
            timestamp: row.timestamp,
            series: "Sub2API",
            value: (seriesBuckets.get(key)?.value ?? 0) + Number(row.value ?? 0),
          });
          totalBuckets.set(row.timestamp, (totalBuckets.get(row.timestamp) ?? 0) + Number(row.value ?? 0));
        }
      } catch (error) {
        warnings.push(`Sub2API aggregate revenue is unavailable: ${error.message ?? "query failed"}`);
      }
    } else {
      warnings.push(`Sub2API reports ${sub2apiConfig.currency}; set DATAOCEAN_REPORTING_CURRENCY=${sub2apiConfig.currency} or add FX conversion before aggregating it.`);
    }
  }

  const rows = [
    ...serializeSeriesBuckets(seriesBuckets, money),
    ...serializeBuckets(totalBuckets, "Total", money),
  ];
  const totalRows = rows.filter((row) => row.series === "Total");
  const latest = Number(totalRows.at(-1)?.value ?? 0);
  const previous = Number(totalRows.at(-2)?.value ?? latest);

  return {
    columns: [
      { key: "timestamp", label: "Time", type: "time" },
      { key: "series", label: "Provider", type: "string" },
      { key: "value", label: metric.name, type: "number", format: "currency", unit: reportingCurrency },
    ],
    rows,
    meta: createMeta({ dataSource, metric, previousValue: previous, warnings }),
  };
}

async function createAggregateRevenueEntriesResult({ dataSource, metric, timeRange, money }) {
  const reportingCurrency = getReportingCurrency();
  const { start } = getRangeWindow(timeRange);
  const warnings = [];
  const entries = [];

  const zhupayRate = getFxRate("CNY", reportingCurrency);
  if (zhupayRate === null) {
    warnings.push(`Missing DATAOCEAN_FX_CNY_TO_${reportingCurrency}; Zhupay rows do not have normalized values.`);
  }
  const zhupay = await revenuePool.query(
    `
      select
        coalesce(endtime, addtime, updated_at) as received_at,
        trade_no,
        out_trade_no,
        type,
        name,
        money
      from zhupay_orders
      where status = 1
        and coalesce(endtime, addtime, updated_at) >= $1
      order by received_at desc
      limit 200
    `,
    [start.toISOString()],
  );
  for (const row of zhupay.rows) {
    entries.push(createRevenueEntryRow({
      receivedAt: row.received_at,
      provider: "Zhupay",
      channel: row.type || "payment",
      amount: row.money,
      currency: "CNY",
      normalizedRate: zhupayRate,
      reportingCurrency,
      note: row.name || row.out_trade_no || row.trade_no || "",
      sourceId: row.trade_no,
    }));
  }

  const yizhifuRate = getFxRate("CNY", reportingCurrency);
  if (yizhifuRate === null) {
    warnings.push(`Missing DATAOCEAN_FX_CNY_TO_${reportingCurrency}; Yizhifu rows do not have normalized values.`);
  }
  const yizhifu = await revenuePool.query(
    `
      select
        coalesce(endtime, addtime, updated_at) as received_at,
        trade_no,
        out_trade_no,
        type,
        name,
        money
      from yizhifu_orders
      where status = 1
        and coalesce(endtime, addtime, updated_at) >= $1
      order by received_at desc
      limit 200
    `,
    [start.toISOString()],
  );
  for (const row of yizhifu.rows) {
    entries.push(createRevenueEntryRow({
      receivedAt: row.received_at,
      provider: "Yizhifu",
      channel: row.type || "payment",
      amount: row.money,
      currency: "CNY",
      normalizedRate: yizhifuRate,
      reportingCurrency,
      note: row.name || row.out_trade_no || row.trade_no || "",
      sourceId: row.trade_no,
    }));
  }
  const yizhifuSnapshotAdjustments = await getYizhifuSnapshotAdjustmentRows({ start });
  for (const row of yizhifuSnapshotAdjustments) {
    entries.push(createRevenueEntryRow({
      receivedAt: row.paid_at,
      receivedAtDateOnly: true,
      provider: "Yizhifu",
      channel: "merchant snapshot",
      amount: row.money,
      currency: "CNY",
      normalizedRate: yizhifuRate,
      reportingCurrency,
      note: `Daily Yizhifu merchant revenue snapshot · ${Number(row.orders ?? 0)} orders`,
      sourceId: `snapshot:${row.day}`,
    }));
  }

  const hanfu = await hanfuPayTotals();
  if (hanfu) {
    warnings.push(...hanfuPayWarnings(hanfu));
    const rate = getFxRate("CNY", reportingCurrency);
    if (rate === null) warnings.push(`Missing DATAOCEAN_FX_CNY_TO_${reportingCurrency}; HanfuPay rows do not have normalized values.`);
    for (const row of await hanfuPayOrders(start)) {
      entries.push(createRevenueEntryRow({
        receivedAt: row.paid_at,
        provider: "HanfuPay",
        channel: row.channel,
        amount: Number(row.net_cents) / 100,
        currency: "CNY",
        normalizedRate: rate,
        reportingCurrency,
        note: row.trade_no,
        sourceId: row.trade_no,
      }));
    }
  }

  const morlane = await morlaneTotals();
  if (morlane) {
    warnings.push(...morlaneWarnings(morlane));
    const rate = getFxRate("USD", reportingCurrency);
    if (rate === null) warnings.push(`Missing DATAOCEAN_FX_USD_TO_${reportingCurrency}; Morlane rows do not have normalized values.`);
    for (const row of await morlaneOrders(start)) {
      entries.push(createRevenueEntryRow({
        receivedAt: row.paid_at, provider: "Morlane", channel: row.network,
        currency: row.asset, amount: row.value, normalizedRate: rate, reportingCurrency,
        note: [row.source, row.request_id || row.order_id || row.payment_id].filter(Boolean).join(" · "),
        sourceId: row.payment_id,
      }));
    }
  }

  const creem = await revenuePool.query(
    `
      select
        source_created_at as received_at,
        id,
        type,
        status,
        currency,
        description,
        order_id,
        case
          when status in ('refunded', 'chargeback') then 0
          else greatest(coalesce(amount_paid, amount, 0) - coalesce(refunded_amount, 0), 0) / 100.0
        end as amount
      from creem_transactions
      where status in ('paid', 'partially_refunded', 'refunded', 'chargeback')
        and source_created_at >= $1
      order by received_at desc
      limit 200
    `,
    [start.toISOString()],
  );
  for (const row of creem.rows) {
    const currency = normalizeCurrency(row.currency || reportingCurrency);
    const rate = getFxRate(currency, reportingCurrency);
    if (rate === null) {
      warnings.push(`Missing DATAOCEAN_FX_${currency}_TO_${reportingCurrency}; Creem ${currency} rows do not have normalized values.`);
    }
    entries.push(createRevenueEntryRow({
      receivedAt: row.received_at,
      provider: "Creem",
      channel: row.type || row.status || "transaction",
      amount: row.amount,
      currency,
      normalizedRate: rate,
      reportingCurrency,
      note: row.description || row.order_id || row.id || "",
      sourceId: row.id,
    }));
  }

  const manual = await revenuePool.query(
    `
      select
        id,
        channel,
        amount,
        currency,
        note,
        received_at
      from manual_revenue_entries
      where received_at >= $1
      order by received_at desc
      limit 200
    `,
    [start.toISOString()],
  );
  for (const row of manual.rows) {
    const currency = normalizeCurrency(row.currency || reportingCurrency);
    const rate = getFxRate(currency, reportingCurrency);
    if (rate === null) {
      warnings.push(`Missing DATAOCEAN_FX_${currency}_TO_${reportingCurrency}; manual ${currency} rows do not have normalized values.`);
    }
    entries.push(createRevenueEntryRow({
      receivedAt: row.received_at,
      provider: "Manual",
      channel: row.channel || "Manual",
      amount: row.amount,
      currency,
      normalizedRate: rate,
      reportingCurrency,
      note: row.note || "",
      sourceId: row.id,
    }));
  }

  const sub2apiConfig = getSub2ApiConfig();
  if (sub2apiConfig.configured) {
    if (sub2apiConfig.currency === reportingCurrency) {
      try {
        const sub2apiEntries = await getSub2ApiRevenueEntryRows({ timeRange });
        entries.push(...sub2apiEntries);
      } catch (error) {
        warnings.push(`Sub2API revenue entries are unavailable: ${error.message ?? "query failed"}`);
      }
    } else {
      warnings.push(`Sub2API reports ${sub2apiConfig.currency}; entries are not normalized into ${reportingCurrency}.`);
    }
  }

  const rows = entries
    .filter((row) => row.received_at)
    .sort((left, right) => Number(right.received_at) - Number(left.received_at))
    .slice(0, 50);
  for (const row of rows) {
    if (row.normalized_value != null) row.normalized_value = money(row.normalized_value);
  }

  return {
    columns: [
      { key: "received_at", label: "Received", type: "time" },
      { key: "provider", label: "Provider", type: "string" },
      { key: "channel", label: "Channel", type: "string" },
      { key: "amount", label: "Amount", type: "number" },
      { key: "currency", label: "Currency", type: "string" },
      { key: "normalized_value", label: reportingCurrency, type: "number", format: "currency", unit: reportingCurrency },
      { key: "note", label: "Note", type: "string" },
    ],
    rows,
    meta: createMeta({ dataSource, metric, previousValue: rows.length, warnings: Array.from(new Set(warnings)) }),
  };
}

const getLocalTotals = singleFlight(async (reportingCurrency) => {
  const warnings = [];
  const zhupayRate = getFxRate("CNY", reportingCurrency);
  let totalRevenue = 0;
  let todayRevenue = 0;
  let transactionCount = 0;
  let customerCount = 0;
  let hasAnyData = false;

  const zhupay = await revenuePool.query(`
      select
        coalesce(sum(money), 0)::numeric as total_revenue,
        coalesce(sum(money) filter (where coalesce(endtime, addtime, updated_at) >= date_trunc('day', now())), 0)::numeric as today_revenue,
        count(*)::int as transaction_count
      from zhupay_orders
      where status = 1
    `);
  const row = zhupay.rows[0] ?? {};
  transactionCount += Number(row.transaction_count ?? 0);
  hasAnyData = hasAnyData || Number(row.transaction_count ?? 0) > 0;

  if (zhupayRate === null) {
    warnings.push(`Missing DATAOCEAN_FX_CNY_TO_${reportingCurrency}; Zhupay is excluded from aggregate revenue.`);
  } else {
    totalRevenue += Number(row.total_revenue ?? 0) * zhupayRate;
    todayRevenue += Number(row.today_revenue ?? 0) * zhupayRate;
  }

  const yizhifuRate = getFxRate("CNY", reportingCurrency);
  const yizhifu = await revenuePool.query(`
      select
        coalesce(sum(money), 0)::numeric as total_revenue,
        coalesce(sum(money) filter (
          where (coalesce(endtime, addtime, updated_at) at time zone 'Asia/Shanghai')::date = (now() at time zone 'Asia/Shanghai')::date
        ), 0)::numeric as today_revenue,
        count(*)::int as transaction_count
      from yizhifu_orders
      where status = 1
    `);
  const yizhifuRow = yizhifu.rows[0] ?? {};
  const yizhifuSnapshotAdjustments = await getYizhifuSnapshotAdjustmentRows();
  const yizhifuAdjustmentRevenue = yizhifuSnapshotAdjustments.reduce((sum, row) => sum + Number(row.money ?? 0), 0);
  const yizhifuAdjustmentTransactions = yizhifuSnapshotAdjustments.reduce((sum, row) => sum + Number(row.orders ?? 0), 0);
  const todayKey = getYizhifuDay(new Date());
  const yizhifuAdjustmentTodayRevenue = yizhifuSnapshotAdjustments
    .filter((row) => row.day === todayKey)
    .reduce((sum, row) => sum + Number(row.money ?? 0), 0);
  const yizhifuTransactions = Number(yizhifuRow.transaction_count ?? 0) + yizhifuAdjustmentTransactions;
  transactionCount += yizhifuTransactions;
  hasAnyData = hasAnyData || yizhifuTransactions > 0;

  if (yizhifuRate === null) {
    warnings.push(`Missing DATAOCEAN_FX_CNY_TO_${reportingCurrency}; Yizhifu is excluded from aggregate revenue.`);
  } else {
    totalRevenue += (Number(yizhifuRow.total_revenue ?? 0) + yizhifuAdjustmentRevenue) * yizhifuRate;
    todayRevenue += (Number(yizhifuRow.today_revenue ?? 0) + yizhifuAdjustmentTodayRevenue) * yizhifuRate;
  }

  const hanfu = await hanfuPayTotals();
  const countWarnings = hanfuPayWarnings(hanfu);
  if (hanfu) {
    warnings.push(...countWarnings);
    transactionCount += Number(hanfu.paid_orders);
    hasAnyData = true;
    const rate = getFxRate("CNY", reportingCurrency);
    if (rate === null) {
      warnings.push(`Missing DATAOCEAN_FX_CNY_TO_${reportingCurrency}; HanfuPay is excluded from aggregate revenue.`);
    } else {
      totalRevenue += Number(hanfu.total) * rate;
      todayRevenue += Number(hanfu.today) * rate;
    }
  }

  const morlane = await morlaneTotals();
  if (morlane) {
    const issues = morlaneWarnings(morlane);
    countWarnings.push(...issues);
    warnings.push(...issues);
    transactionCount += Number(morlane.paid_orders);
    hasAnyData = true;
    const rate = getFxRate("USD", reportingCurrency);
    if (rate === null) {
      warnings.push(`Missing DATAOCEAN_FX_USD_TO_${reportingCurrency}; Morlane is excluded from aggregate revenue.`);
    } else {
      totalRevenue += Number(morlane.total) * rate;
      todayRevenue += Number(morlane.today) * rate;
    }
  }

  const creem = await revenuePool.query(`
    select
      currency,
      coalesce(sum(net_amount), 0)::numeric as total_revenue,
      coalesce(sum(net_amount) filter (where source_created_at >= date_trunc('day', now())), 0)::numeric as today_revenue,
      count(*)::int as transaction_count
    from (
      select
        currency,
        source_created_at,
        case
          when status in ('refunded', 'chargeback') then 0
          else greatest(coalesce(amount_paid, amount, 0) - coalesce(refunded_amount, 0), 0) / 100.0
        end as net_amount
      from creem_transactions
      where status in ('paid', 'partially_refunded', 'refunded', 'chargeback')
    ) tx
    group by currency
  `);
  for (const row of creem.rows) {
    const currency = String(row.currency || reportingCurrency).toUpperCase();
    const rate = getFxRate(currency, reportingCurrency);
    transactionCount += Number(row.transaction_count ?? 0);
    hasAnyData = hasAnyData || Number(row.transaction_count ?? 0) > 0;

    if (rate === null) {
      warnings.push(`Missing DATAOCEAN_FX_${currency}_TO_${reportingCurrency}; Creem ${currency} rows are excluded from aggregate revenue.`);
      continue;
    }
    totalRevenue += Number(row.total_revenue ?? 0) * rate;
    todayRevenue += Number(row.today_revenue ?? 0) * rate;
  }

  const customers = await revenuePool.query("select count(*)::int as count from creem_customers");
  customerCount = Number(customers.rows[0]?.count ?? 0);
  hasAnyData = hasAnyData || customerCount > 0;

  const manual = await revenuePool.query(`
    select
      currency,
      coalesce(sum(amount), 0)::numeric as total_revenue,
      coalesce(sum(amount) filter (where received_at >= date_trunc('day', now())), 0)::numeric as today_revenue,
      count(*)::int as transaction_count
    from manual_revenue_entries
    group by currency
  `);
  for (const row of manual.rows) {
    const currency = normalizeCurrency(row.currency || reportingCurrency);
    const rate = getFxRate(currency, reportingCurrency);
    transactionCount += Number(row.transaction_count ?? 0);
    hasAnyData = hasAnyData || Number(row.transaction_count ?? 0) > 0;

    if (rate === null) {
      warnings.push(`Missing DATAOCEAN_FX_${currency}_TO_${reportingCurrency}; manual ${currency} rows are excluded from aggregate revenue.`);
      continue;
    }
    totalRevenue += Number(row.total_revenue ?? 0) * rate;
    todayRevenue += Number(row.today_revenue ?? 0) * rate;
  }

  return { totalRevenue, todayRevenue, transactionCount, customerCount, hasAnyData, warnings, countWarnings };
});

// Sub2API contributes profit only. A slow upstream or missing exchange
// rate must not delay or mark the transaction and customer counts partial.
const getRevenueTotals = singleFlight(async (reportingCurrency) => {
  const local = await getLocalTotals(reportingCurrency);
  let { totalRevenue, todayRevenue, hasAnyData } = local;
  const warnings = [...local.warnings];
  const sub2apiConfig = getSub2ApiConfig();
  if (sub2apiConfig.configured) {
    if (sub2apiConfig.currency === reportingCurrency) {
      try {
        const summary = await getSub2ApiSummary();
        totalRevenue += Number(summary.totalProfit ?? 0);
        todayRevenue += Number(summary.todayProfit ?? 0);
        hasAnyData = hasAnyData || Number(summary.totalProfit ?? 0) > 0 || Number(summary.requestCount ?? 0) > 0;
      } catch (error) {
        warnings.push(`Sub2API revenue is unavailable: ${error.message ?? "query failed"}`);
      }
    } else {
      warnings.push(`Sub2API reports ${sub2apiConfig.currency}; set DATAOCEAN_REPORTING_CURRENCY=${sub2apiConfig.currency} or add FX conversion before aggregating it.`);
    }
  }

  return {
    totalRevenue,
    todayRevenue,
    hasAnyData,
    warnings,
  };
});

export async function queryMorlaneMetric({ dataSource, metric, query }) {
  const totals = await morlaneTotals();
  const warnings = totals ? morlaneWarnings(totals) : ["Morlane is not configured"];
  const meta = { dataSource, metric, unit: metric.unit, freshness: warnings.length ? "stale" : "cached",
    warnings, generatedAt: totals?.last_success_at ?? new Date().toISOString() };
  const columns = [
    { key: "timestamp", label: "Time", type: "time" },
    { key: "value", label: metric.name, type: "number", format: metric.format, unit: metric.unit },
  ];
  if (metric.key === "morlane_revenue_trend") {
    const rows = totals ? await morlaneDaily(getDailyRangeWindow(query.timeRange).start) : [];
    return { columns, meta, rows: rows.map(r => ({ timestamp: r.paid_at.getTime()/1000, value: Number(r.money) })) };
  }
  if (metric.key === "morlane_recent_orders") {
    const payments = totals ? await morlaneOrders(getRangeWindow(query.timeRange).start, true) : [];
    return {
      columns: dataSource.fields.map(({key, label, type}) => ({
        key, label, type, ...(["value","fee"].includes(key) && { format: "currency", unit: "USD" }),
      })),
      rows: payments.map(r => ({
        received_at: Math.floor((r.paid_at || r.created_at).getTime()/1000),
        status: r.status, channel: r.asset + " · " + r.network, source: r.source,
        amount: Number(r.amount), currency: r.asset, fee: Number(r.fee), value: Number(r.value),
        payment_id: r.payment_id, order_id: r.order_id, request_id: r.request_id,
      })),
      meta,
    };
  }
  const field = { morlane_total_revenue: "total", morlane_today_revenue: "today",
    morlane_total_orders: "paid_orders", morlane_fees: "fees", morlane_refunds: "refunds" }[metric.key];
  if (!field) throw Object.assign(new Error("Unknown Morlane metric"), { status: 400 });
  return { columns, meta, rows: totals ?
    [{ timestamp: Math.floor(Date.now()/1000), value: Number(totals[field]) }] : [] };
}

export async function queryHanfuPayMetric({ dataSource, metric, query }) {
  const totals = await hanfuPayTotals();
  const warnings = totals ? hanfuPayWarnings(totals) : ["HanfuPay is not configured"];
  const meta = { dataSource, metric, unit: metric.unit, freshness: warnings.length ? "stale" : "cached",
    warnings, generatedAt: totals?.last_success_at ?? new Date().toISOString() };
  const timestamp = { key: "timestamp", label: "Time", type: "time" };
  const value = { key: "value", label: metric.name, type: "number", format: metric.format, unit: metric.unit };
  if (metric.key === "hanfupay_revenue_trend") {
    const rows = totals ? await hanfuPayDaily(getDailyRangeWindow(query.timeRange).start) : [];
    return { columns: [timestamp, value], meta,
      rows: rows.map(row => ({ timestamp: row.paid_at.getTime() / 1000, value: Number(row.money) })) };
  }
  if (metric.key === "hanfupay_recent_orders") {
    const orders = totals ? await hanfuPayOrders(getRangeWindow(query.timeRange).start, true) : [];
    return {
      columns: [
        { key: "paid_at", label: "Paid At", type: "time" },
        { key: "channel", label: "Channel", type: "string" },
        { key: "trade_no", label: "HanfuPay Trade No", type: "string" },
        { key: "amount", label: "Order Amount", type: "number", unit: "CNY" },
        { key: "refunded", label: "Refunded Amount", type: "number", format: "currency", unit: "CNY" },
        { key: "value", label: "Net Amount", type: "number", format: "currency", unit: "CNY" },
      ],
      rows: orders.map(row => ({ paid_at: Math.floor(row.paid_at.getTime() / 1000), channel: row.channel,
        trade_no: row.trade_no, amount: Number(row.amount_cents) / 100, refunded: Number(row.refunded_cents) / 100,
        value: Number(row.net_cents) / 100 })),
      meta,
    };
  }
  const field = {
    hanfupay_today_revenue: "today",
    hanfupay_total_revenue: "total",
    hanfupay_total_orders: "paid_orders",
    hanfupay_refunds: "refunds",
  }[metric.key];
  if (!field) throw Object.assign(new Error("Unknown HanfuPay metric"), { status: 400 });
  return { columns: [timestamp, value], meta, rows: totals ?
    [{ timestamp: Math.floor(Date.now() / 1000), value: Number(totals[field]) }] : [] };
}

function addRowsToBuckets({ rows, seriesName, stepSeconds, rate, seriesBuckets, totalBuckets }) {
  for (const row of rows) {
    if (!row.paid_at) {
      continue;
    }
    const seconds = Math.floor(new Date(row.paid_at).getTime() / 1000);
    const bucket = Math.floor(seconds / stepSeconds) * stepSeconds;
    const value = Number(row.money ?? 0) * rate;
    const key = `${seriesName}:${bucket}`;

    seriesBuckets.set(key, {
      timestamp: bucket,
      series: seriesName,
      value: (seriesBuckets.get(key)?.value ?? 0) + value,
    });
    totalBuckets.set(bucket, (totalBuckets.get(bucket) ?? 0) + value);
  }
}

function serializeSeriesBuckets(seriesBuckets, money) {
  return Array.from(seriesBuckets.values())
    .sort((left, right) => left.timestamp - right.timestamp || left.series.localeCompare(right.series))
    .map((row) => ({ ...row, value: money(row.value) }));
}

function serializeBuckets(buckets, series, money) {
  return Array.from(buckets.entries())
    .sort(([a], [b]) => a - b)
    .map(([timestamp, value]) => ({ timestamp, series, value: money(value) }));
}

function createRevenueEntryRow({ receivedAt, receivedAtDateOnly = false, provider, channel, amount, currency, normalizedRate, reportingCurrency, note, sourceId }) {
  const value = Number(amount ?? 0);
  const row = {
    id: `${provider}:${sourceId ?? receivedAt ?? Math.random()}`,
    received_at: Math.floor(new Date(receivedAt).getTime() / 1000),
    provider,
    channel: String(channel || provider),
    amount: provider === "Morlane" ? value : roundMoney(value),
    currency: normalizeCurrency(currency),
    note: String(note || ""),
  };

  if (receivedAtDateOnly) {
    row.received_at_date_only = true;
  }
  if (normalizedRate !== null) {
    row.normalized_value = value * normalizedRate;
  }
  if (row.currency === reportingCurrency && normalizedRate === null) {
    row.normalized_value = value;
  }

  return row;
}

function createMeta({ dataSource, metric, previousValue, warnings }) {
  const reportingCurrency = getReportingCurrency();
  const sourceWarnings = [];
  for (const [name, scheduler] of [["Zhupay", getZhupaySchedulerStatus()], ["Yizhifu", getYizhifuSchedulerStatus()]]) {
    if (metric.key !== "aggregate_customer_count" && scheduler.enabled && scheduler.lastError) {
      sourceWarnings.push(`${name} sync failed. Stored data may be out of date.`);
    }
  }
  return {
    metric: { ...metric, unit: metric.format === "currency" ? reportingCurrency : metric.unit },
    dataSource,
    unit: metric.format === "currency" ? reportingCurrency : metric.unit,
    freshness: "live",
    generatedAt: new Date().toISOString(),
    previousValue,
    warnings: [...warnings, ...sourceWarnings],
  };
}

function getRangeWindow(timeRange) {
  const now = Date.now();
  const config = {
    "1h": { durationMs: 60 * 60 * 1000, stepSeconds: 5 * 60 },
    "1d": { durationMs: 24 * 60 * 60 * 1000, stepSeconds: 60 * 60 },
    "1w": { durationMs: 7 * 24 * 60 * 60 * 1000, stepSeconds: 6 * 60 * 60 },
    "1m": { durationMs: 30 * 24 * 60 * 60 * 1000, stepSeconds: 24 * 60 * 60 },
    all: { durationMs: 365 * 24 * 60 * 60 * 1000, stepSeconds: 24 * 60 * 60 },
  }[timeRange] ?? { durationMs: 24 * 60 * 60 * 1000, stepSeconds: 60 * 60 };

  return {
    start: new Date(now - config.durationMs),
    stepSeconds: config.stepSeconds,
  };
}

function getDailyRangeWindow(timeRange) {
  const now = Date.now();
  const config = {
    "1h": { durationMs: 24 * 60 * 60 * 1000 },
    "1d": { durationMs: 7 * 24 * 60 * 60 * 1000 },
    "1w": { durationMs: 7 * 24 * 60 * 60 * 1000 },
    "1m": { durationMs: 30 * 24 * 60 * 60 * 1000 },
    all: { durationMs: 365 * 24 * 60 * 60 * 1000 },
  }[timeRange] ?? { durationMs: 30 * 24 * 60 * 60 * 1000 };

  return {
    start: new Date(now - config.durationMs),
    stepSeconds: 24 * 60 * 60,
  };
}
