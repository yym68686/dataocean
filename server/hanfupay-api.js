import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";

export const HANFUPAY_ORIGIN = "https://hanfupay.com";
export const PAGE_SIZE = 50;

// Errors seen in the UI or scheduler logs must never include upstream bodies,
// PEM material, request signatures or customer details.
export class HanfuPayError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

function readRsaKey(value, privateKey) {
  const message = privateKey ? "Invalid HanfuPay merchant private key" : "Invalid HanfuPay platform public key";
  if (typeof value !== "string" || !value.trim() || value.length > 16384) throw new HanfuPayError(message, 400);
  // Password inputs strip line breaks from a pasted PEM.
  const pem = value
    .trim()
    .replace(/\\n/g, "\n")
    .replace(/^(-----BEGIN (?:RSA )?(?:PRIVATE|PUBLIC) KEY-----)\s*/, "$1\n")
    .replace(/\s*(-----END (?:RSA )?(?:PRIVATE|PUBLIC) KEY-----)$/, "\n$1");
  const parse = privateKey ? createPrivateKey : createPublicKey;
  const types = privateKey ? ["pkcs8", "pkcs1"] : ["spki", "pkcs1"];
  const wrapped = pem.startsWith("-----BEGIN ");
  if (
    wrapped &&
    !(privateKey ? /^-----BEGIN (RSA )?PRIVATE KEY-----/ : /^-----BEGIN (RSA )?PUBLIC KEY-----/).test(pem)
  ) {
    throw new HanfuPayError(message, 400);
  }
  if (!wrapped && !/^[a-zA-Z0-9+/\s]+={0,2}$/.test(pem)) throw new HanfuPayError(message, 400);
  for (const type of types) {
    try {
      const key = parse(wrapped ? pem : { key: Buffer.from(pem, "base64"), format: "der", type });
      if (key.asymmetricKeyType === "rsa" && key.asymmetricKeyDetails.modulusLength >= 2048) return key;
    } catch {
      // Bare base64 keys can be either PKCS#1 or PKCS#8/SPKI.
    }
  }
  throw new HanfuPayError(message, 400);
}

export function parseHanfuPayKeys({ merchantPrivateKey, platformPublicKey, merchantKey }, authMode = "rsa") {
  if (authMode === "md5" || authMode === "md5-query") {
    // V1 calls this an MD5 key. The order list takes the actual merchant
    // key, not the signature used by V1 payment creation.
    if (typeof merchantKey !== "string" || !/^[a-zA-Z0-9_-]{32}$/.test(merchantKey)) {
      throw new HanfuPayError("Invalid HanfuPay V1 merchant key", 400);
    }
    return { merchantKey, authMode };
  }
  if (authMode !== "rsa") throw new HanfuPayError("Invalid HanfuPay authorization mode", 400);
  return { merchant: readRsaKey(merchantPrivateKey, true), platform: readRsaKey(platformPublicKey, false) };
}

// HanfuPay V2 signs the scalar fields, including 0, but not the order array.
function signingBytes(payload) {
  return Buffer.from(
    Object.keys(payload)
      .filter(
        (k) =>
          !["sign", "sign_type"].includes(k) &&
          payload[k] !== "" &&
          ["string", "number"].includes(typeof payload[k]),
      )
      .sort()
      .map((k) => k + "=" + payload[k])
      .join("&"),
    "utf8",
  );
}

async function requestJson(path, form) {
  let response, body;
  try {
    response = await fetch(HANFUPAY_ORIGIN + path, {
      method: form ? "POST" : "GET",
      body: form ? new URLSearchParams(form) : undefined,
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(12000),
    });
    body = await response.text();
  } catch {
    throw new HanfuPayError("HanfuPay connection failed");
  }
  if (!response.ok) throw new HanfuPayError("HanfuPay merchant request failed");
  try {
    return JSON.parse(body, (key, value, context) =>
      typeof value === "number" && ["pid", "trade_no", "out_trade_no", "api_trade_no"].includes(key)
        ? context.source
        : value,
    );
  } catch {
    throw new HanfuPayError("Invalid HanfuPay response");
  }
}

async function merchantRequest({ pid, merchant, platform }, endpoint, params) {
  const fields = { pid, ...params, timestamp: String(Math.floor(Date.now() / 1000)), sign_type: "RSA" };
  fields.sign = sign("RSA-SHA256", signingBytes(fields), merchant).toString("base64");
  const result = await requestJson("/api/merchant/" + endpoint, fields);
  if (![0, "0"].includes(result?.code)) throw new HanfuPayError("HanfuPay rejected the merchant request");
  if (
    (result.sign_type && result.sign_type !== "RSA") ||
    typeof result.sign !== "string" ||
    !verify("RSA-SHA256", signingBytes(result), platform, Buffer.from(result.sign, "base64"))
  ) {
    throw new HanfuPayError("Invalid HanfuPay response signature");
  }
  if (!/^\d{10}$/.test(String(result.timestamp)) || Math.abs(Date.now() / 1000 - Number(result.timestamp)) > 300) {
    throw new HanfuPayError("Expired HanfuPay response");
  }
  if (result.pid != null && String(result.pid) !== pid) throw new HanfuPayError("HanfuPay merchant mismatch");
  return result;
}

async function legacyOrders({ pid, merchantKey, authMode }, offset) {
  // V1 has one shared endpoint. Fix the operation and origin here so a
  // dashboard definition can never request a refund or redirect the key.
  const params = new URLSearchParams({
    act: "orders",
    limit: String(PAGE_SIZE),
    // Some V1 deployments ignore the documented page and use a row
    // offset. Keep both positions in sync, including on history resumes.
    page: String(offset / PAGE_SIZE + 1),
    offset: String(offset),
  });
  const credentials = { pid, key: merchantKey };
  const query = authMode === "md5-query";
  // Only an explicit administrator choice can put a key in the query.
  // A failed form request must never silently switch transport.
  if (query) {
    params.set("pid", pid);
    params.set("key", merchantKey);
  }
  const result = await requestJson("/api.php?" + params, query ? undefined : credentials);
  if (![1, "1"].includes(result?.code)) {
    throw new HanfuPayError(
      query ? "HanfuPay rejected the V1 order query" : "HanfuPay rejected the V1 form request",
    );
  }
  if (result.pid != null && String(result.pid) !== pid) throw new HanfuPayError("HanfuPay merchant mismatch");
  return result.data;
}

export async function verifyMerchant(config) {
  const info = await merchantRequest(config, "info", {});
  if (String(info.pid) !== config.pid) throw new HanfuPayError("HanfuPay merchant mismatch");
  if (![1, "1"].includes(info.status)) throw new HanfuPayError("HanfuPay merchant is not active");
}

function cents(value) {
  const parts = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(String(value ?? "").trim());
  if (!parts) throw new HanfuPayError("Invalid HanfuPay order amount");
  return Number(parts[1]) * 100 + Number((parts[2] ?? "").padEnd(2, "0"));
}

// The provider's offset-free wall clock is China Standard Time. Do not
// substitute the sync date, or an initial import would inflate today's KPI.
function paidTime(value) {
  const text = String(value ?? "").trim();
  const local = /^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d:\d\d)$/.exec(text);
  const time = local
    ? Date.parse(local[1] + "T" + local[2] + "+08:00")
    : /^\d{10}$/.test(text)
      ? Number(text) * 1000
      : /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(text)
        ? Date.parse(text)
        : NaN;
  if (
    !Number.isFinite(time) ||
    time < Date.UTC(2000, 0, 1) ||
    time > Date.now() + 300000 ||
    (local && new Date(time + 28800000).toISOString().slice(0, 10) !== local[1])
  ) {
    throw new HanfuPayError("Invalid HanfuPay payment time");
  }
  return new Date(time).toISOString();
}

export function normalizeHanfuPayOrder(row, pid) {
  const tradeNo = String(row?.trade_no ?? "").trim();
  if (!/^[A-Za-z0-9_-]{1,96}$/.test(tradeNo) || !/^[0-4]$/.test(String(row?.status))) {
    throw new HanfuPayError("Invalid HanfuPay order");
  }
  if (row.pid != null && String(row.pid) !== pid) throw new HanfuPayError("HanfuPay merchant mismatch");
  if (row.currency && row.currency !== "CNY") throw new HanfuPayError("Invalid HanfuPay order currency");
  const status = Number(row.status);
  const amount = cents(row.money);
  const refunded = status === 2 ? amount : cents(row.refundmoney || row.refund_money || 0);
  if (refunded > amount) throw new HanfuPayError("Invalid HanfuPay order amount");
  return {
    trade_no: tradeNo,
    channel:
      typeof row.type === "string" && /^[a-z0-9_-]{1,32}$/i.test(row.type) ? row.type.toLowerCase() : "payment",
    status,
    amount_cents: amount,
    refunded_cents: refunded,
    paid_at:
      status === 1 || (status === 2 && row.endtime && !String(row.endtime).startsWith("0000-"))
        ? paidTime(row.endtime)
        : null,
  };
}

export async function readHanfuPayPage(config, offset) {
  // Omitting status is intentional: an earlier payment can later be frozen
  // or refunded. A paid-only feed would leave its old amount in the totals.
  if (!Number.isSafeInteger(offset) || offset < 0 || offset % PAGE_SIZE !== 0)
    throw new HanfuPayError("Invalid HanfuPay order offset");
  const data =
    config.authMode === "md5" || config.authMode === "md5-query"
      ? await legacyOrders(config, offset)
      : (await merchantRequest(config, "orders", { offset, limit: PAGE_SIZE })).data;
  if (!Array.isArray(data) || data.length > PAGE_SIZE) throw new HanfuPayError("Invalid HanfuPay order list");
  return data.map((row) => normalizeHanfuPayOrder(row, config.pid));
}
