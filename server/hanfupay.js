import { randomUUID } from "node:crypto";
import { pool, revenuePool } from "./database.js";
import { connectorVault } from "./connectorVault.js";
import { singleFlight } from "./singleFlight.js";
import { HanfuPayError, PAGE_SIZE, parseHanfuPayKeys, readHanfuPayPage, verifyMerchant } from "./hanfupay-api.js";

const SYNC_INTERVAL = 60000;
const MAX_PAGES = 4;
const changed = () => new HanfuPayError("HanfuPay settings changed. Reopen settings", 409);

async function settings() {
  // Keep PostgreSQL microseconds for the compare-and-set after a network read.
  return (await pool.query("select *, last_success_at::text as sync_token from hanfupay_settings where singleton"))
    .rows[0];
}

async function transaction(work) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    const result = await work(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

// Always refresh the head, then advance a durable cursor through history.
// Old payments can be refunded even when no new orders have arrived.
async function readBatch(config, historyOffset = 0) {
  const orders = new Map();
  let offset = 0;
  for (let page = 0; page < MAX_PAGES; page++) {
    const rows = await readHanfuPayPage(config, offset);
    const before = orders.size;
    for (const order of rows) {
      if (!orders.has(order.trade_no)) orders.set(order.trade_no, order);
    }
    if (rows.length && orders.size === before) throw new HanfuPayError("HanfuPay pagination stalled");
    if (rows.length < PAGE_SIZE) {
      offset = 0;
      break;
    }
    offset = Math.max(offset + rows.length, historyOffset);
  }
  return { orders: [...orders.values()], offset };
}

async function storeBatch(client, pid, batch) {
  await client.query(
    `
    insert into hanfupay_orders as o
      (pid, trade_no, channel, status, paid_at, amount_cents, refunded_cents)
    select $1, trade_no, channel, status, paid_at, amount_cents, refunded_cents
      from jsonb_to_recordset($2::jsonb) as rows(
        trade_no text, channel text, status smallint, paid_at timestamptz,
        amount_cents bigint, refunded_cents bigint)
    on conflict (pid, trade_no) do update set
      channel = excluded.channel, status = excluded.status, paid_at = coalesce(excluded.paid_at, o.paid_at),
      amount_cents = excluded.amount_cents, refunded_cents = excluded.refunded_cents
    where (o.channel, o.status, o.paid_at, o.amount_cents, o.refunded_cents)
      is distinct from (excluded.channel, excluded.status, coalesce(excluded.paid_at, o.paid_at),
                        excluded.amount_cents, excluded.refunded_cents)
  `,
    [pid, JSON.stringify(batch.orders)],
  );
  await client.query(
    `
    update hanfupay_settings set history_offset = $1, last_success_at = now(), last_error = null,
      last_full_sync_at = case when $1::bigint = 0 then now() else last_full_sync_at end
    where singleton
  `,
    [batch.offset],
  );
  return { ok: true, syncedOrders: batch.orders.length, moreHistory: batch.offset !== 0 };
}

export function createHanfuPayConnector(vault = connectorVault()) {
  let pending;
  let timer;
  // Preserve existing V2 ciphertext. Bind each V1 key to both the merchant
  // and the administrator's choice of where it may be transmitted.
  const context = (pid, mode) => (mode === "rsa" ? "hanfupay:v1:" + pid : "hanfupay:" + mode + ":v1:" + pid);
  async function decrypt(row) {
    try {
      return await vault.open(context(row.pid, row.auth_mode), row.sealed_keys);
    } catch {
      throw new HanfuPayError("HanfuPay saved credentials unavailable. Enter the credentials again", 409);
    }
  }

  async function candidate(input) {
    const pid = String(input.pid ?? "").trim();
    if (!/^[1-9]\d{0,17}$/.test(pid)) throw new HanfuPayError("Invalid HanfuPay merchant ID", 400);
    const current = await settings();
    if ((current?.revision ?? null) !== (input.revision ?? null)) throw changed();
    const authMode = input.authMode ?? "rsa";
    if (!["rsa", "md5", "md5-query"].includes(authMode)) {
      throw new HanfuPayError("Invalid HanfuPay authorization mode", 400);
    }
    const rsa = authMode === "rsa";
    const keys = {};
    const names = rsa ? ["merchantPrivateKey", "platformPublicKey"] : ["merchantKey"];
    for (const name of names) {
      if (typeof (input[name] ?? "") !== "string") throw new HanfuPayError("Invalid HanfuPay keys", 400);
      keys[name] = input[name]?.trim();
    }
    if (names.some((name) => !keys[name])) {
      if (current?.pid !== pid || current.auth_mode !== authMode) {
        throw new HanfuPayError(
          rsa ? "Enter both HanfuPay keys for this merchant" : "Enter the HanfuPay V1 merchant key",
          400,
        );
      }
      const saved = await decrypt(current);
      for (const name of names) keys[name] ||= saved[name];
    }
    const config = { pid, ...parseHanfuPayKeys(keys, authMode) };
    // The V1 merchant profile returns settlement details and echoes the
    // secret. Validate this connection solely through the order list.
    if (rsa) await verifyMerchant(config);
    return { config, keys, current, authMode };
  }

  async function check(input) {
    const { config } = await candidate(input);
    const rows = await readHanfuPayPage(config, 0);
    return { ok: true, firstPageCount: rows.length };
  }

  async function save(input, userId) {
    if (typeof input.syncEnabled !== "boolean") throw new HanfuPayError("Invalid HanfuPay sync setting", 400);
    const { config, keys, current, authMode } = await candidate(input);
    const { pid } = config;
    const batch = await readBatch(config);
    let sealed;
    try {
      sealed = await vault.seal(context(pid, authMode), keys);
    } catch {
      throw new HanfuPayError("HanfuPay key storage unavailable", 503);
    }
    // Never hold a DB connection while contacting the provider. Commit the
    // first orders together with the settings, or keep the working setup.
    return transaction(async (client) => {
      const write = await client.query(
        `
        insert into hanfupay_settings as h (pid, sealed_keys, revision, sync_enabled, auth_mode)
        values ($1, $2, $3, $4, $6)
        on conflict (singleton) do update set
          pid = excluded.pid, sealed_keys = excluded.sealed_keys, revision = excluded.revision,
          sync_enabled = excluded.sync_enabled, auth_mode = excluded.auth_mode, updated_at = now(),
          last_full_sync_at = case when h.pid = excluded.pid and h.auth_mode = excluded.auth_mode then h.last_full_sync_at end
        where h.revision = $5
      `,
        [pid, sealed, randomUUID(), input.syncEnabled, current?.revision ?? null, authMode],
      );
      if (!write.rowCount) throw changed();
      await client.query(
        `
        insert into audit_logs(user_id, action, resource_type, resource_id)
        values ($1, 'configure', 'connector', 'hanfupay')
      `,
        [userId],
      );
      return storeBatch(client, pid, batch);
    });
  }

  async function run(scheduled) {
    const current = await settings();
    if (scheduled && !current?.sync_enabled) return;
    if (!current) throw new HanfuPayError("HanfuPay is not configured", 409);
    try {
      const config = { pid: current.pid, ...parseHanfuPayKeys(await decrypt(current), current.auth_mode) };
      const batch = await readBatch(config, Number(current.history_offset));
      return await transaction(async (client) => {
        const same = await client.query(
          `
          select 1 from hanfupay_settings where revision = $1 and
            last_success_at is not distinct from $2::timestamptz for update
        `,
          [current.revision, current.sync_token],
        );
        if (!same.rowCount) throw changed();
        return storeBatch(client, config.pid, batch);
      });
    } catch (err) {
      const safe = err instanceof HanfuPayError ? err : new HanfuPayError("HanfuPay synchronization failed");
      await pool.query(
        `update hanfupay_settings set last_error = $1
        where revision = $2 and last_success_at is not distinct from $3::timestamptz`,
        [safe.message, current.revision, current.sync_token],
      );
      throw safe;
    }
  }

  function sync(scheduled = false) {
    if (!pending) {
      pending = run(scheduled).finally(() => {
        pending = undefined;
      });
    }
    const work = pending;
    return scheduled ? work : work.then((result) => result ?? sync(false));
  }

  function start() {
    if (timer) return;
    const tick = () => sync(true).catch(() => console.warn("[hanfupay] sync failed; check connector status"));
    setTimeout(tick, 5000).unref();
    timer = setInterval(tick, SYNC_INTERVAL);
    timer.unref();
  }

  async function status(admin = false) {
    const row = await hanfuPayTotals();
    return {
      configured: !!row,
      authMode: row?.auth_mode ?? null,
      ...(admin && { keyStorage: await vault.state() }),
      ...(admin && row && { pid: row.pid, revision: row.revision }),
      scheduler: { enabled: !!row?.sync_enabled, running: !!pending, lastError: row?.last_error ?? null },
      historyPending: !!row && !row.last_full_sync_at,
      lastSyncAt: row?.last_success_at ?? null,
      lastFullSyncAt: row?.last_full_sync_at ?? null,
      paidOrders: Number(row?.paid_orders ?? 0),
      netCny: Number(row?.total ?? 0),
    };
  }

  return { status, save, check, sync, start };
}

export const hanfuPay = createHanfuPayConnector();

export const hanfuPayTotals = singleFlight(async () => {
  const result = await revenuePool.query(`
    select h.pid, h.revision, h.auth_mode, h.sync_enabled, h.last_error, h.last_full_sync_at, h.last_success_at,
      count(o.trade_no) filter (where o.status = 1 and o.net_cents > 0) as paid_orders,
      coalesce(sum(o.net_cents),0) / 100.0 as total,
      coalesce(sum(o.net_cents) filter (where (o.paid_at at time zone 'Asia/Shanghai')::date =
        (now() at time zone 'Asia/Shanghai')::date),0) / 100.0 as today,
      coalesce(sum(o.refunded_cents),0) / 100.0 as refunds
    from hanfupay_settings h left join hanfupay_orders o on o.pid = h.pid and o.status in (1,2)
    group by h.singleton
  `);
  return result.rows[0];
});

export function hanfuPayWarnings(row) {
  if (!row) return [];
  const warnings = [];
  if (!row.last_full_sync_at) warnings.push("HanfuPay history is still loading");
  if (row.last_error) warnings.push("HanfuPay sync failed. Stored data may be out of date.");
  else if (!row.sync_enabled) warnings.push("HanfuPay automatic sync is off");
  return warnings;
}

export async function hanfuPayDaily(start) {
  // UTC midnight represents the label of the Shanghai business day, as
  // expected by the dashboard's date-only chart axis.
  const result = await revenuePool.query(
    `
    select (paid_at at time zone 'Asia/Shanghai')::date::timestamp at time zone 'UTC' as paid_at,
      sum(net_cents) / 100.0 as money
    from hanfupay_orders inner join hanfupay_settings using (pid)
    where status = 1 and net_cents > 0 and paid_at >= $1
    group by 1 order by 1
  `,
    [start],
  );
  return result.rows;
}

export async function hanfuPayOrders(start, includeRefunds = false) {
  const result = await revenuePool.query(
    `
    select trade_no, channel, paid_at, amount_cents, refunded_cents, net_cents
    from hanfupay_orders inner join hanfupay_settings using (pid)
    where status in (1, 2) and ($2 or net_cents > 0) and paid_at >= $1
    order by paid_at desc, trade_no desc limit 200
  `,
    [start, includeRefunds],
  );
  return result.rows;
}
