import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

export type LocaleCode = "en" | "zh";

type I18nContextValue = {
  locale: LocaleCode;
  intlLocale: string;
  setLocale: (locale: LocaleCode) => void;
  toggleLocale: () => void;
  l: (zh: string, en: string) => string;
  tx: (text?: string | null) => string;
  te: (group: string, value?: string | null) => string;
};

const LOCALE_STORAGE_KEY = "dataocean-locale";

const enumText = {
  zh: {
    role: { admin: "管理员", member: "成员" },
    scope: { admin: "管理员", user: "用户" },
    status: {
      live: "实时",
      synced: "已同步",
      polling: "轮询中",
      error: "错误",
      draft: "草稿",
      waiting: "等待中",
      enabled: "启用",
      disabled: "禁用",
    },
    severity: { info: "信息", warning: "警告", critical: "严重" },
    aggregation: { sum: "求和", avg: "平均", count: "计数", p50: "P50", p95: "P95", latest: "最新" },
    format: { currency: "货币", percent: "百分比", number: "数字", duration: "耗时", bytes: "字节" },
    auth: {
      none: "无",
      "api-key": "API Key",
      bearer: "Bearer",
      basic: "Basic",
      oauth: "OAuth",
      rsa: "RSA",
      "server-key": "服务端 Key",
    },
    kind: {
      "custom-api": "自定义 API",
      postgres: "PostgreSQL",
      prometheus: "Prometheus",
      stripe: "Stripe",
      analytics: "应用分析",
      zhupay: "Zhupay",
      yizhifu: "易支付",
      hanfupay: "汉付 Pay",
      creem: "Creem",
      sub2api: "Sub2API",
      nl2pcb: "NL2PCB",
      manual: "手动",
      aggregate: "聚合",
      webhook: "Webhook",
      csv: "CSV",
    },
  },
  en: {
    role: { admin: "Admin", member: "Member" },
    scope: { admin: "Admin", user: "User" },
    status: {
      live: "Live",
      synced: "Synced",
      polling: "Polling",
      error: "Error",
      draft: "Draft",
      waiting: "Waiting",
      enabled: "Enabled",
      disabled: "Disabled",
    },
    severity: { info: "Info", warning: "Warning", critical: "Critical" },
    aggregation: { sum: "Sum", avg: "Average", count: "Count", p50: "P50", p95: "P95", latest: "Latest" },
    format: { currency: "Currency", percent: "Percent", number: "Number", duration: "Duration", bytes: "Bytes" },
    auth: {
      none: "None",
      "api-key": "API key",
      bearer: "Bearer",
      basic: "Basic",
      oauth: "OAuth",
      rsa: "RSA",
      "server-key": "Server key",
    },
  },
} as const;

const entityZh: Record<string, string> = {
  "Revenue Aggregate": "收入聚合",
  "Normalized revenue view across connected payment providers.": "跨已连接支付渠道的标准化收入视图。",
  "Reporting currency": "记账币种",
  "Display currencies": "显示币种",
  Project: "项目",
  Events: "事件数",
  Subscriptions: "订阅数",
  Orders: "订单数",
  "Manual revenue entries received today in the configured reporting currency.":
    "按记账币种汇总今天收到的手动收入。",
  "All manual revenue entries normalized to the configured reporting currency.":
    "所有手动收入按记账币种折算后的合计。",
  "Count of manually entered revenue records.": "手动录入的收款记录总数。",
  "Manual revenue entries grouped by channel and normalized to reporting currency.":
    "所选期间各渠道的累计手动收入，按记账币种折算。",
  "Latest manually entered revenue records.": "最近手动录入的收款记录。",
  "Paid Zhupay order revenue reported by merchant info.": "Zhupay 商户信息中已支付订单的收入。",
  "Current Zhupay merchant balance.": "当前 Zhupay 商户余额。",
  "Number of paid orders today.": "今天已支付的订单数。",
  "Total Zhupay order count reported by merchant info.": "Zhupay 商户报告的累计订单数。",
  "Paid Zhupay order amount aggregated by time bucket.": "按时间段汇总 Zhupay 已支付订单的金额。",
  "Latest paid orders synced from Zhupay.": "最近从 Zhupay 同步的已支付订单。",
  "Net paid Creem revenue for the current day in the configured reporting currency.":
    "按记账币种统计 Creem 今天的净收入。",
  "Net paid Creem revenue synced into DataOcean.": "从 Creem 同步到 DataOcean 的累计净收入。",
  "Active and trialing subscriptions synced from Creem.": "从 Creem 同步的有效订阅和试用订阅。",
  "Net Creem transaction revenue aggregated by time bucket.": "按时间段汇总 Creem 交易净收入。",
  "Latest transactions synced from Creem.": "最近从 Creem 同步的交易。",
  Revenue: "收入",
  Timestamp: "时间戳",
  Time: "时间",
  Series: "序列",
  Provider: "渠道",
  Channel: "渠道",
  Amount: "金额",
  Currency: "币种",
  Value: "值",
  "Normalized Value": "标准化金额",
  Note: "备注",
  "Received At": "收款时间",
  "Captured At": "采集时间",
  "Created At": "创建时间",
  "Paid At": "支付时间",
  "Zhupay Payments": "Zhupay 支付",
  "Real Zhupay merchant balance, paid orders, and payment notifications.":
    "真实 Zhupay 商户余额、已支付订单和支付通知。",
  "Yizhifu Payments": "易支付",
  "Real Yizhifu merchant balance, paid orders, and payment notifications.":
    "真实易支付商户余额、已支付订单和支付通知。",
  "Merchant Balance": "商户余额",
  "Today Revenue": "今日收入",
  "Yesterday Revenue": "昨日收入",
  "Total Orders": "总订单数",
  "Today Orders": "今日订单数",
  "Zhupay Trade No": "Zhupay 交易号",
  "Yizhifu Trade No": "易支付交易号",
  "Merchant Order No": "商户订单号",
  "Payment Type": "支付类型",
  "Payment Status": "支付状态",
  Product: "商品",
  "Order Amount": "订单金额",
  "Manual Revenue": "手动收入",
  "Manually entered revenue for offline transfers, crypto payments, and non-standard channels.":
    "用于线下转账、加密货币收款和非标准渠道的手动收入记录。",
  "Entry ID": "记录 ID",
  "Uni API Web": "Uni API Web",
  "Application analytics project for uni-api-web landing traffic, source attribution, and signup conversion.":
    "用于 uni-api-web 落地页流量、来源归因和注册转化的应用分析项目。",
  "Occurred At": "发生时间",
  "Event Name": "事件名称",
  Source: "来源",
  Medium: "媒介",
  Campaign: "活动",
  "Referrer Host": "来源域名",
  "Landing Path": "落地路径",
  "Anonymous ID": "匿名 ID",
  "User ID": "用户 ID",
  "Conversion Rate": "转化率",
  "Creem Payments": "Creem 支付",
  "Real Creem transactions, customers, subscriptions, and webhook events.":
    "真实 Creem 交易、客户、订阅和 Webhook 事件。",
  "Sub2API Usage": "Sub2API 用量",
  "Sub2API usage spend converted into earned revenue at the configured profit rate.":
    "将 Sub2API 用量花费按配置分成比例转换为你的收入。",
  "NL2PCB Admin": "NL2PCB 管理后台",
  "NL2PCB admin users, jobs, feedback, and product activity from the server-side Admin API.":
    "来自服务端 Admin API 的 NL2PCB 用户、项目、反馈和产品活动。",
  Operations: "运营",
  "Event At": "事件时间",
  "Event Type": "事件类型",
  Title: "标题",
  Type: "类型",
  Actor: "参与者",
  Status: "状态",
  Email: "邮箱",
  Disabled: "已禁用",
  "Last Login": "最近登录",
  "Group ID": "分组 ID",
  "Total Spend": "总花费",
  "Earned Revenue": "已赚收入",
  "Today Spend": "今日花费",
  "Today Earned": "今日已赚",
  "Profit Rate": "分成比例",
  "Total Revenue": "总收入",
  Transactions: "交易数",
  Customers: "客户数",
  "Active Subscriptions": "活跃订阅",
  "Transaction ID": "交易 ID",
  "Transaction Type": "交易类型",
  "Transaction Status": "交易状态",
  "Amount Paid": "支付金额",
  "Refunded Amount": "退款金额",
  "Customer ID": "客户 ID",
  "Subscription ID": "订阅 ID",
  "Daily Revenue": "每日收入",
  "Daily Revenue by Provider": "按渠道每日收入",
  "Revenue Entries": "收入明细",
  "Total Earned": "总已赚",
  "Manual Today Revenue": "手动今日收入",
  "Manual Total Revenue": "手动总收入",
  "Manual Entries": "手动记录数",
  "Manual Revenue Trend": "手动收入趋势",
  "Manual Recent Entries": "最近手动记录",
  "Revenue Trend": "收入趋势",
  "Recent Paid Orders": "最近支付订单",
  "Creem Today Revenue": "Creem 今日收入",
  "Creem Total Revenue": "Creem 总收入",
  "Creem Customers": "Creem 客户",
  "Creem Active Subscriptions": "Creem 活跃订阅",
  "Creem Revenue Trend": "Creem 收入趋势",
  "Creem Recent Transactions": "Creem 最近交易",
  "Sub2API Today Earned": "Sub2API 今日已赚",
  "Sub2API Total Earned": "Sub2API 总已赚",
  "Sub2API Total Spend": "Sub2API 总花费",
  "Sub2API Requests": "Sub2API 请求数",
  "Sub2API Daily Earned": "Sub2API 每日已赚",
  "Sub2API Channel Breakdown": "Sub2API 渠道明细",
  "NL2PCB Users": "NL2PCB 用户数",
  "NL2PCB Active Users": "NL2PCB 活跃用户",
  "NL2PCB Jobs": "NL2PCB 项目数",
  "NL2PCB Feedback": "NL2PCB 反馈数",
  "NL2PCB Activity": "NL2PCB 活动",
  "NL2PCB Recent Activity": "NL2PCB 最近活动",
  Users: "用户",
  "Active Users": "活跃用户",
  Jobs: "项目",
  Feedback: "反馈",
  "Activity Trend": "活动趋势",
  "Recent Activity": "最近活动",
  "Recent Transactions": "最近交易",
  "Command Center": "收入概览",
  Received: "收款时间",
  "Trade No": "交易号",
  "Order No": "订单号",
  "Net Amount": "净额",
  Requests: "请求数",
  Cost: "成本",
  Group: "分组",
  "merchant snapshot": "商户快照",
  payment: "支付",
  "Aggregated revenue cockpit across connected providers.": "汇总各渠道的收入、交易和客户数据。",
  "Zhupay Revenue": "Zhupay 收入",
  "Zhupay merchant balance, order revenue, and paid order detail.": "Zhupay 商户余额、订单收入和已支付订单明细。",
  "Yizhifu Revenue": "易支付收入",
  "Yizhifu merchant balance, order revenue, and paid order detail.": "易支付商户余额、订单收入和已支付订单明细。",
  "Creem Revenue": "Creem 收入",
  "Creem transaction revenue, customers, subscriptions, and transaction detail.":
    "Creem 交易收入、客户、订阅和交易明细。",
  "Sub2API Earnings": "Sub2API 收益",
  "Sub2API codex and codexplus usage cost converted into earned revenue.":
    "Sub2API codex 和 codexplus 用量花费转换后的收益。",
  "NL2PCB Operations": "NL2PCB 运营",
  "NL2PCB users, project jobs, feedback, and product activity.": "NL2PCB 用户、项目任务、反馈和产品活动。",
  "Revenue beats daily target": "收入超过每日目标",
  "API latency remains under 120ms": "API 延迟保持在 120ms 以下",
  "Checkout conversion above 6%": "结账转化率高于 6%",
  "Error budget burn stays normal": "错误预算消耗保持正常",
  "Normalized paid revenue across payment providers for the current day.": "当前日期跨支付渠道的标准化已支付收入。",
  "Normalized paid revenue across all connected payment providers.": "所有已连接支付渠道的标准化已支付收入。",
  "Paid transaction count across connected payment providers.": "已连接支付渠道的已支付交易数。",
  "Known customer count across providers that expose customer records.": "可提供客户记录的渠道中的已知客户数。",
  "Daily provider revenue and normalized daily total revenue in one chart.":
    "在一张图中展示各渠道每日收入和标准化每日总收入。",
  "Latest revenue entries from Zhupay, Creem, and manual income channels.":
    "来自 Zhupay、Creem 和手动收入渠道的最新收入明细。",
  "Latest revenue entries from Zhupay, Creem, manual income, and Sub2API earnings channels.":
    "来自 Zhupay、Creem、手动收入和 Sub2API 收益渠道的最新收入明细。",
  "Latest revenue entries from Zhupay, Yizhifu, Creem, manual income, and Sub2API earnings channels.":
    "来自 Zhupay、易支付、Creem、手动收入和 Sub2API 收益渠道的最新收入明细。",
  "Paid Yizhifu order revenue reported by merchant info.": "易支付商户信息报告的已支付订单收入。",
  "Current Yizhifu merchant balance.": "当前易支付商户余额。",
  "Number of paid Yizhifu orders today.": "今日易支付已支付订单数。",
  "Total Yizhifu order count reported by merchant info.": "易支付商户信息报告的总订单数。",
  "Paid Yizhifu order amount aggregated by time bucket.": "按时间桶聚合的易支付已支付订单金额。",
  "Latest paid orders synced from Yizhifu.": "从易支付同步的最新已支付订单。",
  "Today earned revenue from configured Sub2API channels at the configured profit rate.":
    "按配置分成比例计算的 Sub2API 渠道今日已赚收入。",
  "Cumulative earned revenue from configured Sub2API channels at the configured profit rate.":
    "按配置分成比例计算的 Sub2API 渠道累计已赚收入。",
  "Cumulative actual cost reported by the configured Sub2API groups.": "配置的 Sub2API 分组报告的累计实际花费。",
  "Total request count across configured Sub2API groups.": "配置的 Sub2API 分组累计请求数。",
  "Daily earned revenue by Sub2API channel plus total.": "Sub2API 各渠道和总计的每日已赚收入。",
  "Cost, earned revenue, requests, and profit rate for configured Sub2API channels.":
    "配置的 Sub2API 渠道花费、已赚收入、请求数和分成比例。",
  "Total NL2PCB accounts cached from the Admin API.": "从 Admin API 缓存的 NL2PCB 账号总数。",
  "NL2PCB accounts that are not disabled.": "未禁用的 NL2PCB 账号。",
  "Account created": "账号创建",
  "Total NL2PCB project jobs cached from the Admin API.": "从 Admin API 缓存的 NL2PCB 项目总数。",
  "Total NL2PCB feedback records cached from the Admin API.": "从 Admin API 缓存的 NL2PCB 反馈总数。",
  "Daily NL2PCB users, jobs, and feedback activity.": "NL2PCB 用户、项目和反馈的每日活动。",
  "Latest NL2PCB users, jobs, and feedback events cached from the Admin API.":
    "从 Admin API 缓存的 NL2PCB 最近用户、项目和反馈事件。",
  "Normalized revenue collected today.": "今日已收款的标准化收入。",
  "Normalized lifetime paid revenue.": "历史累计标准化已支付收入。",
  "Paid transactions from connected providers.": "来自已连接渠道的已支付交易。",
  "Known customers from customer-aware providers.": "来自可识别客户渠道的已知客户。",
  "Daily Zhupay, Creem, Manual, and normalized total revenue.":
    "Zhupay、Creem、手动收入以及标准化总收入的每日数据。",
  "Daily Zhupay, Creem, Manual, Sub2API, and normalized total revenue.":
    "Zhupay、Creem、手动收入、Sub2API 以及标准化总收入的每日数据。",
  "Daily Zhupay, Yizhifu, Creem, Manual, Sub2API, and normalized total revenue.":
    "Zhupay、易支付、Creem、手动收入、Sub2API 以及标准化总收入的每日数据。",
  "Latest income entries from all connected and manual revenue channels.":
    "所有已连接渠道和手动收入渠道的最新收入明细。",
  "Today earned revenue from Sub2API channel spend.": "Sub2API 渠道花费转换出的今日已赚收入。",
  "Cumulative earned revenue from Sub2API channel spend.": "Sub2API 渠道花费转换出的累计已赚收入。",
  "Cumulative Sub2API actual cost before the profit-rate conversion.": "分成比例换算前的 Sub2API 累计实际花费。",
  "Total requests reported by configured Sub2API groups.": "配置的 Sub2API 分组报告的累计请求数。",
  "Daily Earned by Channel": "按渠道每日已赚",
  "Daily earned revenue from codex, codexplus, and total Sub2API usage.":
    "codex、codexplus 和 Sub2API 总计的每日已赚收入。",
  "Channel Breakdown": "渠道明细",
  "Configured Sub2API group cost, earned revenue, request count, and rate.":
    "配置的 Sub2API 分组花费、已赚收入、请求数和分成比例。",
  "Daily users, jobs, and feedback activity from the NL2PCB Admin API cache.":
    "来自 NL2PCB Admin API 缓存的每日用户、项目和反馈活动。",
  "Latest NL2PCB users, jobs, and feedback events cached locally.": "本地缓存的 NL2PCB 最近用户、项目和反馈事件。",
  "Revenue reported by Zhupay merchant info.": "Zhupay 商户信息报告的收入。",
  "Revenue reported by Yizhifu merchant info.": "易支付商户信息报告的收入。",
  "Current merchant balance.": "当前商户余额。",
  "Paid order count today.": "今日已支付订单数。",
  "Total order count from Zhupay.": "Zhupay 总订单数。",
  "Total order count from Yizhifu.": "易支付总订单数。",
  "Paid order amount aggregated from locally synced Zhupay orders.": "基于本地同步 Zhupay 订单聚合的已支付金额。",
  "Paid order amount aggregated from locally synced Yizhifu orders.": "基于本地同步易支付订单聚合的已支付金额。",
  "Latest paid orders stored from Zhupay sync and notify callbacks.":
    "来自 Zhupay 同步和通知回调的最新已支付订单。",
  "Latest paid orders stored from Yizhifu sync and notify callbacks.": "来自易支付同步和通知回调的最新已支付订单。",
  "Net revenue from Creem transactions today.": "今日 Creem 交易净收入。",
  "Total net Creem revenue cached locally.": "本地缓存的 Creem 总净收入。",
  "Customers synced from Creem.": "从 Creem 同步的客户。",
  "Active and trialing subscriptions from Creem.": "来自 Creem 的活跃和试用订阅。",
  "Net Creem transaction amount aggregated from local cache.": "基于本地缓存聚合的 Creem 交易净额。",
  "Latest Creem transactions from sync or verified webhooks.": "来自同步或已验证 Webhook 的最新 Creem 交易。",
  Total: "总计",
  Manual: "手动",
  Zhupay: "Zhupay",
  Yizhifu: "易支付",
  "Morlane Revenue": "Morlane 收入",
  "Live USDC and USDT payments, including Polygon USDC.e settled as USDC. Excludes refunds and internal funding.":
    "汇总 USDC、USDT 及按 USDC 结算的 Polygon USDC.e，扣除已确认退款，不含内部补款。",
  "Stablecoin receipts, fees and payment details.": "稳定币实收、手续费和支付明细。",
  "Morlane payments": "Morlane 支付记录",
  "Payment Time": "支付时间",
  "Payment ID": "支付编号",
  "Order ID": "订单编号",
  "Merchant Reference": "商户请求编号",
  "Asset and network": "币种与网络",
  "Credited Amount": "原币实收",
  "Processing Fees": "手续费",
  "Revenue after refunds": "扣退款后收入",
  "USDC, accepted Polygon USDC.e and USDT receipts after refunds, before fees.": "USDC、等值结算的 Polygon USDC.e 和 USDT 实收扣除已确认退款，手续费单列。",
  "Payments credited today in Shanghai time.": "按北京时间统计今日实收。",
  "Distinct Morlane payments with a positive credit after refunds.": "扣除已退款金额后仍有收入的支付笔数，多次到账只计一笔。",
  "Morlane fees on credited payments, shown separately from revenue.": "已入账支付的手续费，单独展示，不从总收入扣除。",
  "Daily credited revenue, excluding refunded transactions.": "按北京时间统计每日实收，扣除已确认退款。",
  "Latest 200 payments, including pending payments and refunds.": "所选时间内最近 200 笔支付，包含待支付和退款记录。未支付时显示创建时间。",
  "Confirmed Morlane refunds already excluded from revenue.": "已从收入中扣除的 Morlane 已确认退款。",
  created: "已创建",
  address_assigned: "已分配地址",
  waiting_payment: "待支付",
  detected: "已检测",
  confirming: "确认中",
  paid: "已支付",
  under_review: "审核中",
  partially_paid: "部分支付",
  overpaid: "超额支付",
  expired: "已过期",
  late_paid: "逾期到账",
  wrong_network: "网络不符",
  wrong_asset: "币种不符",
  refunding: "退款中",
  refunded: "已退款",
  failed: "失败",
  cancelled: "已取消",
  HanfuPay: "汉付 Pay",
  "HanfuPay Trade No": "汉付订单号",
  "HanfuPay Revenue": "汉付 Pay 收入",
  "Direct merchant connection for Alipay and WeChat Pay orders, net of refunds.":
    "直连汉付商户，汇总支付宝和微信支付订单，扣除已退款金额。",
  "HanfuPay net revenue, refunds and order details.": "汉付 Pay 的净收入、退款与订单明细。",
  "Net Revenue": "净收入",
  "Paid Orders": "实收订单数",
  "Recent Orders": "最近订单",
  "Paid HanfuPay orders less refunds, excluding frozen orders.": "已支付订单扣除退款后的收入，不含冻结订单。",
  "Net HanfuPay revenue paid today in Shanghai time.": "按北京时间统计今日汉付净收入。",
  "Paid HanfuPay orders with a positive net amount.": "扣除退款后仍有收入的汉付订单数。",
  "Total confirmed partial and full refunds.": "已确认的部分退款和全额退款总额。",
  "Daily HanfuPay net revenue by payment date.": "按支付日统计的汉付每日净收入。",
  "Latest 200 paid and refunded HanfuPay orders.": "所选时间内最近 200 笔已付款及退款订单。",
  alipay: "支付宝",
  wxpay: "微信支付",
  Creem: "Creem",
  Sub2API: "Sub2API",
  NL2PCB: "NL2PCB",
  User: "用户",
  Job: "项目",
  active: "活跃",
  disabled: "已禁用",
  codex: "codex",
  codexplus: "codexplus",
};

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<LocaleCode>(() => readInitialLocale());
  const intlLocale = locale === "zh" ? "zh-CN" : "en-US";

  useEffect(() => {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    document.documentElement.lang = intlLocale;
  }, [intlLocale, locale]);

  const value = useMemo<I18nContextValue>(() => {
    const l = (zh: string, en: string) => (locale === "zh" ? zh : en);
    const tx = (text?: string | null) => {
      if (!text) {
        return "";
      }
      if (text === "Command Center" && locale === "en") return "Revenue overview";
      if (text === "alipay" && locale === "en") return "Alipay";
      if (text === "wxpay" && locale === "en") return "WeChat Pay";
      return locale === "zh" ? (entityZh[text] ?? text) : text;
    };
    const te = (group: string, rawValue?: string | null) => {
      if (!rawValue) {
        return "";
      }
      const value = String(rawValue);
      const groupMap = (enumText[locale] as Record<string, Record<string, string>>)[group];
      return groupMap?.[value] ?? value;
    };

    return {
      locale,
      intlLocale,
      setLocale: setLocaleState,
      toggleLocale: () => setLocaleState((current) => (current === "zh" ? "en" : "zh")),
      l,
      tx,
      te,
    };
  }, [intlLocale, locale]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  const context = useContext(I18nContext);
  if (!context) {
    throw new Error("useI18n must be used inside I18nProvider");
  }
  return context;
}

export function getBrowserTimeZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

function readInitialLocale(): LocaleCode {
  const stored = window.localStorage.getItem(LOCALE_STORAGE_KEY);
  if (stored === "zh" || stored === "en") {
    return stored;
  }
  return navigator.language.toLowerCase().startsWith("zh") ? "zh" : "en";
}
