import { useState, type FormEvent } from "react";
import { CheckCircle2, ExternalLink, LockKeyhole } from "lucide-react";
import { apiClient, type MorlaneCheck, type MorlaneStatus } from "../api/client";
import { dateLabel } from "../lib/format";
import { useI18n } from "../lib/i18n";
import { useTask, useWorkspace } from "../lib/workspace";
import { ErrorLine, Modal, Spinner } from "./common";

export function MorlaneSettings({
  status,
  close,
  reload,
}: {
  status: MorlaneStatus;
  close: () => void;
  reload: () => void;
}) {
  const { l, intlLocale } = useI18n();
  const { notify, refresh } = useWorkspace();
  const task = useTask();
  const [action, setAction] = useState<"test" | "save">();
  const [tested, setTested] = useState<MorlaneCheck>();
  const switching = tested && status.configured && status.merchantId !== tested.merchantId;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const save = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "save";
    const fields = new FormData(form);
    const input = {
      apiKey: String(fields.get("apiKey") ?? "").trim(),
      syncEnabled: fields.has("syncEnabled"),
      onlyTopups: fields.has("onlyTopups"),
      revision: status.revision,
    };
    setAction(save ? "save" : "test");
    void task.run(async () => {
      if (!save || !tested) {
        setTested(undefined);
        setTested(await apiClient.testMorlane(input));
        return;
      }
      const result = await apiClient.saveMorlane({ ...input, merchantId: tested.merchantId });
      form.reset();
      close();
      reload();
      refresh();
      notify(
        l(
          `Morlane 已连接，同步了 ${result.syncedOrders} 笔支付`,
          `Morlane connected. Synced ${result.syncedOrders} payments.`,
        ),
      );
    });
  }

  return (
    <Modal title={l("配置 Morlane", "Configure Morlane")} close={close} busy={task.busy}>
      <form
        className="fields connector-settings"
        autoComplete="off"
        onSubmit={submit}
        onInput={() => {
          setTested(undefined);
          task.setError("");
        }}
      >
        <p className="explain">
          {l("在 ", "In ")}
          <a className="link" href="https://morlane.fugue.pro/developers" rel="noreferrer" target="_blank">
            {l("Morlane 开发者中心", "Morlane Developers")} <ExternalLink size={13} />
          </a>
          {l(
            " 创建 live 密钥，预设选「仅读取支付」。",
            ", create a live key and select “Read payments only”.",
          )}{" "}
          <code>payments:read</code>
        </p>
        <label>
          Morlane API Key
          <input
            type="password"
            name="apiKey"
            autoComplete="new-password"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={220}
            disabled={task.busy}
            required={!status.configured}
            placeholder={
              status.configured ? l("留空沿用已保存的密钥", "Leave blank to keep the saved key") : "ml_live_…"
            }
          />
        </label>
        <label className="connector-auto">
          <input type="checkbox" name="onlyTopups" defaultChecked={status.onlyTopups} disabled={task.busy} />
          {l("仅统计 0-0 充值", "Include only 0-0 top-ups")}
        </label>
        <label className="connector-auto">
          <input
            type="checkbox"
            name="syncEnabled"
            disabled={task.busy}
            defaultChecked={status.configured ? status.scheduler.enabled : true}
          />
          {l("每分钟同步，定期复查历史支付", "Sync every minute and recheck payment history daily")}
        </label>
        <div className="connector-hint">
          <LockKeyhole />
          {l(
            "密钥由服务器加密保存。实收扣除已退款金额后计入总收入，手续费单列。",
            "The key is encrypted on the server. Revenue excludes confirmed refunds. Fees are shown separately.",
          )}
        </div>
        {tested && (
          <div className="connector-hint success" role="status">
            <CheckCircle2 />
            <span>
              {l("验证成功 · 商户 ", "Verified · Merchant ")}
              <code>{tested.merchantId}</code>
              <br />
              {l(
                `首页读取到 ${tested.firstPageCount} 笔支付`,
                `${tested.firstPageCount} payments on the first page`,
              )}
              {tested.expiresAt && l(" · 到期 ", " · Expires ") + dateLabel(tested.expiresAt, intlLocale)}
            </span>
          </div>
        )}
        {switching && (
          <p role="alert" className="explain">
            {l("保存后将改为统计新商户的收款。", "Saving will switch revenue reporting to the new merchant.")}
          </p>
        )}
        <ErrorLine text={task.error} />
        <div className="actions">
          <button className="btn" type="submit" value="test" disabled={task.busy}>
            {task.busy && action === "test" && <Spinner />}
            {l("测试连接", "Test connection")}
          </button>
          <button className="btn primary" type="submit" value="save" disabled={task.busy || !tested}>
            {task.busy && action === "save" && <Spinner />}
            {l("保存并同步", "Save and sync")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
