import { randomUUID } from "node:crypto";
import { connectorVault } from "./connectorVault.js";
import { pool, revenuePool, transaction } from "./database.js";
import { MorlaneError, readMorlaneBatch, verifyMorlaneKey } from "./morlane-api.js";
import { singleFlight } from "./singleFlight.js";

const DAY = 86_400_000;
const context = (merchant) => "morlane:live:v1:" + merchant;
const changed = () => new MorlaneError("Morlane settings changed. Reopen settings", 409);
const settings = async () =>
  (await pool.query("select *, last_success_at::text as sync_token from morlane_settings where singleton"))
    .rows[0];

function syncWindow(row) {
  if (row.active_page) return row.active_page;
  if (!row.checkpoint || !row.last_full_sync_at || Date.now() - row.last_full_sync_at.getTime() >= DAY)
    return {};
  // updatedAfter is exclusive. Repeat a small overlap to cover clock skew,
  // timestamps rounded by PostgreSQL, and updates during a page traversal.
  return { after: new Date(row.checkpoint.getTime() - 120_000).toISOString() };
}

async function storeBatch(client, merchantId, { rows, cursor, after, through }) {
  await client.query(
    `
    insert into morlane_payments as p
      (merchant_id,payment_id,order_id,request_id,source,topup,status,asset,network,created_at,
       updated_at,paid_at,amount,fee,unsupported,funding,credits)
    select $1, r.* from jsonb_to_recordset($2::jsonb) as r(
      payment_id text,order_id text,request_id text,source text,topup boolean,status text,asset text,
      network text,created_at timestamptz,updated_at timestamptz,paid_at timestamptz,amount numeric,
      fee numeric,unsupported boolean,funding boolean,credits jsonb)
    on conflict (merchant_id,payment_id) do update set
      order_id=excluded.order_id, request_id=excluded.request_id, source=excluded.source,
      topup=excluded.topup, status=excluded.status, asset=excluded.asset, network=excluded.network,
      updated_at=excluded.updated_at, paid_at=case when excluded.paid_at is not null then least(p.paid_at,excluded.paid_at) end,
      amount=excluded.amount, fee=excluded.fee, unsupported=excluded.unsupported,
      funding=excluded.funding, credits=excluded.credits
    where p.updated_at <= excluded.updated_at
  `,
    [merchantId, JSON.stringify(rows)],
  );
  // A cursor and watermark are a pair. Publish the next checkpoint only
  // when the last page commits, even if a restart splits the sync.
  await client.query(
    `
    update morlane_settings set active_page=$1, last_success_at=clock_timestamp(), last_error=null,
      last_full_sync_at=case when $2 then now() else last_full_sync_at end,
      checkpoint=case when $1::jsonb is null then $3::timestamptz else checkpoint end
    where singleton
  `,
    [cursor ? { cursor, after, through } : null, !cursor && !after, through],
  );
  return { ok: true, syncedOrders: rows.filter((r) => !r.funding).length, moreHistory: !!cursor };
}

export function createMorlaneConnector(vault = connectorVault(), fetcher = fetch) {
  let pending;
  let timer;
  async function decrypt(row) {
    try {
      return (await vault.open(context(row.merchant_id), row.sealed_key)).apiKey;
    } catch {
      throw new MorlaneError("Morlane saved key unavailable. Enter it again", 409);
    }
  }

  async function candidate(input) {
    const current = await settings();
    if ((current?.revision ?? null) !== (input.revision ?? null)) throw changed();
    if (typeof input.onlyTopups !== "boolean" || typeof (input.apiKey ?? "") !== "string") {
      throw new MorlaneError("Invalid Morlane settings", 400);
    }
    let apiKey = input.apiKey?.trim();
    if (!apiKey && current) apiKey = await decrypt(current);
    const info = await verifyMorlaneKey(apiKey, fetcher);
    return { current, config: { ...info, apiKey, onlyTopups: input.onlyTopups } };
  }

  async function check(input) {
    const { config } = await candidate(input);
    const batch = await readMorlaneBatch(config, {}, 1, fetcher);
    return {
      ok: true,
      merchantId: config.merchantId,
      expiresAt: config.expiresAt,
      firstPageCount: batch.rows.filter((p) => !p.funding).length,
    };
  }

  async function save(input, userId) {
    if (typeof input.syncEnabled !== "boolean") throw new MorlaneError("Invalid Morlane settings", 400);
    const { current, config } = await candidate(input);
    if (config.merchantId !== input.merchantId)
      throw new MorlaneError("Test this Morlane connection first", 409);
    const { merchantId, onlyTopups, expiresAt } = config;
    const batch = await readMorlaneBatch(config, {}, 1, fetcher);
    let sealed;
    try {
      sealed = await vault.seal(context(merchantId), { apiKey: config.apiKey });
    } catch {
      throw new MorlaneError("Morlane key storage unavailable", 503);
    }
    return transaction(async (client) => {
      const write = await client.query(
        `
        insert into morlane_settings as s (merchant_id, sealed_key, revision, sync_enabled, only_topups, expires_at)
        values ($1,$2,$3,$4,$5,$6)
        on conflict (singleton) do update set
          merchant_id=excluded.merchant_id, sealed_key=excluded.sealed_key, revision=excluded.revision,
          sync_enabled=excluded.sync_enabled, only_topups=excluded.only_topups, expires_at=excluded.expires_at,
          last_full_sync_at=null, checkpoint=null
        where s.revision=$7
      `,
        [
          merchantId,
          sealed,
          randomUUID(),
          input.syncEnabled,
          onlyTopups,
          expiresAt,
          current?.revision ?? null,
        ],
      );
      if (!write.rowCount) throw changed();
      await client.query(
        "insert into audit_logs(user_id,action,resource_type,resource_id) values($1,'configure','connector','morlane')",
        [userId],
      );
      return storeBatch(client, merchantId, batch);
    });
  }

  async function run(scheduled) {
    const current = await settings();
    if (scheduled && !current?.sync_enabled) return;
    if (!current) throw new MorlaneError("Morlane is not configured", 409);
    const guard = [current.revision, current.sync_token];
    try {
      const config = {
        merchantId: current.merchant_id,
        onlyTopups: current.only_topups,
        apiKey: await decrypt(current),
      };
      const batch = await readMorlaneBatch(config, syncWindow(current), 3, fetcher);
      return await transaction(async (client) => {
        const same = await client.query(
          `select 1 from morlane_settings where revision=$1
          and last_success_at is not distinct from $2::timestamptz for update`,
          guard,
        );
        if (!same.rowCount) throw changed();
        return storeBatch(client, current.merchant_id, batch);
      });
    } catch (error) {
      const safe = error instanceof MorlaneError ? error : new MorlaneError("Morlane synchronization failed");
      await pool.query(
        `update morlane_settings set last_error=$3,
          active_page=case when $4 then null else active_page end
        where revision=$1 and last_success_at is not distinct from $2::timestamptz`,
        [...guard, safe.message, safe.message === "Morlane cursor expired"],
      );
      throw safe;
    }
  }

  function sync(scheduled = false) {
    pending ??= run(scheduled).finally(() => {
      pending = undefined;
    });
    return scheduled ? pending : pending.then((result) => result ?? sync());
  }

  function start() {
    if (timer) return;
    const tick = () => sync(true).catch(() => console.warn("[morlane] sync failed; check connector status"));
    setTimeout(tick, 8000).unref();
    timer = setInterval(tick, 60_000);
    timer.unref();
  }

  async function status(admin = false) {
    const row = await morlaneTotals();
    return {
      configured: !!row,
      ...(admin && { keyStorage: await vault.state() }),
      ...(admin && row && { revision: row.revision, merchantId: row.merchant_id, expiresAt: row.expires_at }),
      onlyTopups: !!row?.only_topups,
      scheduler: { enabled: !!row?.sync_enabled, running: !!pending, lastError: row?.last_error ?? null },
      historyPending: !!row?.pending,
      lastSyncAt: row?.last_success_at ?? null,
      lastFullSyncAt: row?.last_full_sync_at ?? null,
      paidOrders: Number(row?.paid_orders ?? 0),
      payments: Number(row?.payments ?? 0),
      totalUsd: Number(row?.total ?? 0),
      feesUsd: Number(row?.fees ?? 0),
      refundedUsd: Number(row?.refunds ?? 0),
      warnings: morlaneWarnings(row),
    };
  }

  return { status, check, save, sync, start };
}

export const morlane = createMorlaneConnector();

export const morlaneTotals = singleFlight(
  async () =>
    (
      await revenuePool.query(`
  select s.merchant_id,s.revision,s.only_topups,s.sync_enabled,s.expires_at,s.last_full_sync_at,
    s.last_success_at,s.last_error,s.active_page is not null as pending,
    count(p.payment_id) as payments, count(*) filter (where p.unsupported) as unsupported,
    count(*) filter (where p.amount>0 and p.status<>'refunded') as paid_orders,
    coalesce(sum(p.amount) filter (where p.status<>'refunded'),0) as total,
    coalesce(sum(p.amount) filter (where p.status='refunded'),0) as refunds,
    coalesce(sum(p.fee) filter (where p.status<>'refunded'),0) as fees,
    (select coalesce(sum(money),0) from morlane_income where
      (paid_at at time zone 'Asia/Shanghai')::date=(now() at time zone 'Asia/Shanghai')::date) as today
  from morlane_settings s left join morlane_active_payments p using(merchant_id)
  group by s.singleton
`)
    ).rows[0],
);

export function morlaneWarnings(row) {
  if (!row) return [];
  const warnings = [];
  if (row.pending) warnings.push("Morlane history is still loading");
  if (row.last_error) warnings.push("Morlane sync failed. Stored data may be out of date.");
  else if (!row.sync_enabled) warnings.push("Morlane automatic sync is off");
  if (Number(row.unsupported)) warnings.push("Morlane excludes unsupported assets");
  if (row.expires_at && row.expires_at.getTime() - Date.now() < 7 * DAY)
    warnings.push("Renew the Morlane key");
  return warnings;
}

export async function morlaneDaily(start) {
  return (
    await revenuePool.query(
      `
    select (paid_at at time zone 'Asia/Shanghai')::date::timestamp at time zone 'UTC' as paid_at, sum(money) as money
    from morlane_income where paid_at >= $1 group by 1 order by 1
  `,
      [start],
    )
  ).rows;
}

export async function morlaneOrders(start, includeUnpaid = false) {
  return (
    await revenuePool.query(
      `
    select payment_id, order_id, request_id, source, status, asset, network, created_at, paid_at, amount, fee,
           case when status='refunded' then 0 else amount end as value
    from morlane_active_payments
    where ($2 or (amount>0 and status<>'refunded')) and coalesce(paid_at,created_at) >= $1
    order by coalesce(paid_at,created_at) desc,payment_id desc limit 200
  `,
      [start, includeUnpaid],
    )
  ).rows;
}
