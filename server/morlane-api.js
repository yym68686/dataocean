const BASE = "https://morlane.fugue.pro/api/v1/";
const PAGE_SIZE = 100;
const SUPPORTED = new Set(["USDC", "USDT"]);
const FUNDING = new Set(["gas_wallet_funding", "asset_reserve_funding", "merchant_funding"]);
const CREDITED = new Set(["paid", "overpaid", "refunding", "refunded"]);
const VARIABLE = new Set(["partially_paid", "late_paid", "confirming", ...CREDITED]);

export class MorlaneError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

const invalid = () => new MorlaneError("Invalid Morlane response");
const timestamp = (s) => typeof s === "string" && Number.isFinite(Date.parse(s)) && Date.parse(s) > 0;
const identifier = (s) => typeof s === "string" && /^[a-zA-Z0-9_.:-]{1,160}$/.test(s);

function decimal(value) {
  // Pass exact decimals to PostgreSQL. Never convert a merchant's stablecoin
  // balance to cents, including during reconciliation of multiple receipts.
  if (typeof value !== "string" || !/^\d{1,20}(?:\.\d{1,18})?$/.test(value)) throw invalid();
  return value;
}

function units(value) {
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole + fraction.padEnd(18, "0"));
}

function receiptEvents(p, amount) {
  if (!Array.isArray(p.receipts)) return [];
  const seen = new Set();
  const events = [];
  let total = 0n;
  for (const tx of p.receipts) {
    if (!tx?.confirmed || !tx.canonical || tx.status !== "confirmed" || tx.paymentId !== p.id) continue;
    if (!tx.receiptKey || !timestamp(tx.observedAt) || !tx.amount || seen.has(tx.receiptKey)) continue;
    seen.add(tx.receiptKey);
    const money = decimal(tx.amount);
    total += units(money);
    events.push({ at: tx.observedAt, money });
  }
  // Some historical payments do not contain itemized receipts. Use their
  // recorded credit once and never sum both the receipts and the cumulative total.
  return total === units(amount) ? events : [];
}

export function normalizeMorlanePayment(p, config) {
  if (!p || p.merchantId !== config.merchantId || p.environment !== "live") {
    throw new MorlaneError("Morlane merchant or environment mismatch");
  }
  if (!identifier(p.id) || !identifier(p.status) || !timestamp(p.updatedAt) || !timestamp(p.createdAt))
    throw invalid();
  const purpose = String(p.metadata?.purpose ?? "");
  const topup = p.metadata?.source === "0-0" && purpose === "top_up";
  if (config.onlyTopups && !topup) throw invalid();
  const funding = [purpose, p.addressMode].some((s) => FUNDING.has(String(s).trim().toLowerCase()));
  if (p.amountPolicy && !["exact", "actual_received"].includes(p.amountPolicy)) throw invalid();
  const actual = p.amountPolicy === "actual_received";
  const eligible = !funding && (actual ? VARIABLE : CREDITED).has(p.status);
  const amount = !eligible ? "0" : actual ? decimal(p.creditedAmount || "0") : decimal(p.receivedAmount);
  const asset = String(p.receivedAsset || p.asset || "")
    .trim()
    .toUpperCase();
  const network = String(p.receivedNetwork || p.network || "").trim();
  if (!identifier(asset) || !network || network.length > 100) throw invalid();
  // Preserve the received token in transaction details. Only Morlane's explicit
  // Polygon USDC settlement qualifies a bridged payment for the same USD rate.
  const equivalent =
    asset === "USDC.E" &&
    network === "Polygon" &&
    p.acceptedEquivalent === true &&
    p.settlementAsset === "USDC" &&
    p.settlementNetwork === "Polygon";
  const unsupported = !SUPPORTED.has(asset) && !equivalent && units(amount) > 0n;
  const credited = !unsupported && units(amount) > 0n;
  const refunded = p.status === "refunded";
  const events = credited ? receiptEvents(p, amount) : [];
  const paidAt = timestamp(p.firstConfirmedAt)
    ? p.firstConfirmedAt
    : (events.map((e) => e.at).sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? p.updatedAt);
  return {
    payment_id: p.id,
    order_id: identifier(p.orderId) ? p.orderId : null,
    request_id: identifier(p.metadata?.requestId) ? p.metadata.requestId : null,
    source: identifier(p.metadata?.source) ? p.metadata.source : null,
    topup,
    status: p.status,
    asset,
    network,
    unsupported,
    funding,
    created_at: p.createdAt,
    updated_at: p.updatedAt,
    paid_at: credited ? paidAt : null,
    amount: credited ? amount : "0",
    fee: credited ? decimal(p.feeAmount || "0") : "0",
    credits: credited && !refunded ? events : [],
  };
}

async function get(apiKey, path, fetcher) {
  let res;
  try {
    res = await fetcher(BASE + path, {
      method: "GET",
      headers: { Authorization: "Bearer " + apiKey, Accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new MorlaneError("Morlane connection failed");
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    if ([401, 403].includes(res.status))
      throw new MorlaneError("Morlane denied access. Check key and expiry", 400);
    if (res.status === 400 && path.includes("cursor=")) throw new MorlaneError("Morlane cursor expired");
    throw new MorlaneError("Morlane service unavailable");
  }
  try {
    return await res.json();
  } catch {
    throw invalid();
  }
}

export async function verifyMorlaneKey(apiKey, fetcher = fetch) {
  if (typeof apiKey !== "string" || !/^ml_live_[A-Za-z0-9_-]{12,200}$/.test(apiKey)) {
    throw new MorlaneError("Enter a live Morlane API key", 400);
  }
  const self = (await get(apiKey, "api-keys/self", fetcher))?.data;
  if (!identifier(self?.merchantId) || self.environment !== "live") throw invalid();
  if (!Array.isArray(self.scopes) || self.scopes.length !== 1 || self.scopes[0] !== "payments:read") {
    throw new MorlaneError("Grant only payments:read to the Morlane key", 400);
  }
  const expiresAt = self.expiresAt?.startsWith?.("0001-") ? null : (self.expiresAt ?? null);
  if (expiresAt !== null && (!timestamp(expiresAt) || Date.parse(expiresAt) <= Date.now())) {
    throw new MorlaneError("Morlane denied access. Check key and expiry", 400);
  }
  return { merchantId: self.merchantId, expiresAt };
}

export async function readMorlaneBatch(config, window = {}, maxPages = 3, fetcher = fetch) {
  const params = new URLSearchParams({ limit: String(PAGE_SIZE) });
  if (config.onlyTopups) {
    params.set("metadataSource", "0-0");
    params.set("metadataPurpose", "top_up");
  }
  const after = window.after ?? null;
  if (after) params.set("updatedAfter", after);
  let cursor = window.cursor ?? null;
  let through = window.through ?? null;
  const rows = new Map();
  const seen = new Set();
  for (let i = 0; i < maxPages; i++) {
    if (cursor) {
      seen.add(cursor);
      params.set("cursor", cursor);
    }
    const page = await get(config.apiKey, "payments?" + params, fetcher);
    if (
      !Array.isArray(page?.data) ||
      page.data.length > PAGE_SIZE ||
      typeof page.hasMore !== "boolean" ||
      !timestamp(page.updatedThrough) ||
      (through && through !== page.updatedThrough) ||
      (after && Date.parse(page.updatedThrough) < Date.parse(after))
    )
      throw invalid();
    through = page.updatedThrough;
    for (const p of page.data) {
      const row = normalizeMorlanePayment(p, config);
      if (rows.has(row.payment_id)) throw new MorlaneError("Morlane pagination stalled");
      rows.set(row.payment_id, row);
    }
    if (!page.hasMore) {
      cursor = null;
      break;
    }
    cursor = page.nextCursor;
    if (
      !page.data.length ||
      typeof cursor !== "string" ||
      !cursor ||
      cursor.length > 2048 ||
      seen.has(cursor)
    ) {
      throw new MorlaneError("Morlane pagination stalled");
    }
  }
  return { rows: [...rows.values()], cursor, after, through };
}
