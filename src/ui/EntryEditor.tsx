import { useState } from "react";
import { apiClient } from "../api/client";
import type { ManualRevenueEntry } from "../domain/types";
import { getBrowserTimeZone, useI18n } from "../lib/i18n";
import { useWorkspace, useTask } from "../lib/workspace";
import { ErrorLine, Modal, Save } from "./common";

function localDateTime(date: Date) {
  const timestamp = date.getTime() - date.getTimezoneOffset() * 60000;
  return new Date(timestamp).toISOString().slice(0, 19);
}

export function EntryEditor({
  entry,
  close,
  channels = [],
}: {
  entry?: ManualRevenueEntry;
  close: () => void;
  channels?: string[];
}) {
  const { l } = useI18n();
  const { notify, refresh } = useWorkspace();
  const task = useTask();
  const [when] = useState(() => localDateTime(entry ? new Date(entry.receivedAt) : new Date()));
  const [currency, setCurrency] = useState(entry?.currency ?? "CNY");
  return (
    <Modal
      title={entry ? l("修改收入", "Edit revenue") : l("记录收入", "Add revenue")}
      close={close}
      busy={task.busy}
    >
      <form
        className="fields"
        onSubmit={(e) => {
          e.preventDefault();
          const values = new FormData(e.currentTarget);
          const channel = String(values.get("channel")).trim();
          const date = String(values.get("date"));
          void task.run(async () => {
            if (!channel) throw new Error(l("请输入收款渠道", "Enter a channel"));
            const input = {
              amount: Number(values.get("amount")),
              channel,
              currency,
              receivedAt: entry && date === when ? entry.receivedAt : new Date(date).toISOString(),
              note: String(values.get("note")).trim(),
            };
            if (entry) await apiClient.updateManualRevenueEntry(entry.id, input);
            else await apiClient.createManualRevenueEntry(input);
            refresh();
            notify(entry ? l("已更新收入记录", "Revenue updated") : l("已记入手动收入", "Revenue recorded"));
            close();
          });
        }}
      >
        <div className="pair">
          <label>
            {l("收款金额", "Amount")}
            <input
              type="number"
              name="amount"
              data-autofocus
              inputMode="decimal"
              min="0.00000001"
              step="0.00000001"
              max="999999999999.99"
              required
              placeholder="0.00"
              defaultValue={entry?.amount}
            />
          </label>
          <label>
            {l("币种", "Currency")}
            <input
              list="codes"
              value={currency}
              onChange={(e) => setCurrency(e.target.value.toUpperCase())}
              required
              minLength={3}
              maxLength={12}
              pattern="[A-Z0-9]{3,12}"
              placeholder="CNY"
            />
            <datalist id="codes">
              {["CNY", "USD", "USDT", "USDC", "EUR", "JPY", "HKD"].map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </label>
        </div>
        <label>
          {l("收款渠道", "Channel")}
          <input
            name="channel"
            list="channels"
            maxLength={80}
            required
            placeholder={l("如银行转账", "e.g. Bank transfer")}
            defaultValue={entry?.channel}
          />
          <datalist id="channels">
            {channels.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </label>
        <label>
          {l("收款时间", "Received at")} · {getBrowserTimeZone()}
          <input type="datetime-local" name="date" required defaultValue={when} step="1" />
        </label>
        <label>
          {l("备注（选填）", "Note (optional)")}
          <textarea name="note" rows={3} defaultValue={entry?.note} maxLength={1000} />
        </label>
        <ErrorLine text={task.error} />
        <div className="actions">
          <button type="button" disabled={task.busy} className="btn" onClick={close}>
            {l("取消", "Cancel")}
          </button>
          <Save busy={task.busy} label={entry ? undefined : l("记入收入", "Record revenue")} />
        </div>
      </form>
    </Modal>
  );
}
