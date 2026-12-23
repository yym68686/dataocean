import { useState, type FormEvent } from "react";
import { CheckCircle2, LockKeyhole } from "lucide-react";
import { apiClient, type HanfuPayStatus } from "../api/client";
import { useI18n } from "../lib/i18n";
import { useTask, useWorkspace } from "../lib/workspace";
import { ErrorLine, Modal, Spinner } from "./common";

export function HanfuPaySettings({
  status,
  close,
  reload,
}: {
  status: HanfuPayStatus;
  close: () => void;
  reload: () => void;
}) {
  const { l } = useI18n();
  const { notify, refresh } = useWorkspace();
  const task = useTask();
  const [pid, setPid] = useState(status.pid ?? "");
  const [action, setAction] = useState<"test" | "save">();
  const [tested, setTested] = useState(false);
  const switching = status.configured && pid.trim() !== status.pid;
  const reuse = status.configured && !switching;
  const placeholder = reuse
    ? l("留空沿用已保存的密钥", "Leave blank to keep the saved key")
    : l("粘贴 PEM 或 Base64 密钥", "Paste a PEM or Base64 key");

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const test = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "test";
    const fields = new FormData(form);
    const input = {
      pid: pid.trim(),
      revision: status.revision,
      merchantPrivateKey: String(fields.get("merchantPrivateKey") ?? ""),
      platformPublicKey: String(fields.get("platformPublicKey") ?? ""),
      syncEnabled: fields.has("syncEnabled"),
    };
    setAction(test ? "test" : "save");
    setTested(false);
    void task.run(async () => {
      if (test) {
        await apiClient.testHanfuPay(input);
        setTested(true);
        return;
      }
      const result = await apiClient.saveHanfuPay(input);
      form.reset();
      close();
      reload();
      refresh();
      notify(l(`已保存并同步 ${result.syncedOrders} 笔订单`, `Saved and synced ${result.syncedOrders} orders`));
    });
  }

  return (
    <Modal title={l("配置汉付 Pay", "Configure HanfuPay")} close={close} busy={task.busy}>
      <form
        className="fields hanfu-settings"
        autoComplete="off"
        onSubmit={submit}
        onInput={() => {
          setTested(false);
          task.setError("");
        }}
      >
        <p className="explain">
          {l(
            "从汉付商户后台的「个人资料 → API 信息」复制密钥。仅查询商户资料与订单，无需修改支付回调。",
            "Copy the keys from Profile → API information in HanfuPay. DataOcean only reads merchant details and orders. Keep your payment callback unchanged.",
          )}
        </p>
        <label>
          {l("商户号 PID", "Merchant ID (PID)")}
          <input
            name="pid"
            data-autofocus
            required
            inputMode="numeric"
            pattern="[1-9][0-9]{0,17}"
            maxLength={18}
            disabled={task.busy}
            value={pid}
            onChange={(event) => setPid(event.target.value)}
            placeholder={l("填写汉付商户号", "Enter merchant ID")}
          />
        </label>
        <label>
          {l("商户私钥", "Merchant private key")}
          <input
            type="password"
            name="merchantPrivateKey"
            maxLength={16384}
            autoComplete="new-password"
            spellCheck={false}
            disabled={task.busy}
            required={!reuse}
            placeholder={placeholder}
          />
        </label>
        <label>
          {l("平台公钥", "Platform public key")}
          <textarea
            name="platformPublicKey"
            rows={3}
            maxLength={16384}
            autoCapitalize="none"
            spellCheck={false}
            disabled={task.busy}
            required={!reuse}
            placeholder={placeholder}
          />
        </label>
        <label className="hanfu-auto">
          <input
            name="syncEnabled"
            type="checkbox"
            disabled={task.busy}
            defaultChecked={status.configured ? status.scheduler.enabled : true}
          />
          {l("每分钟自动同步并复查历史订单", "Sync and recheck past orders every minute")}
        </label>
        {switching && (
          <p className="explain" role="status">
            {l(
              "切换商户后，总收入只统计新商户的汉付订单。请重新填写两把密钥。",
              "After switching, only the new merchant’s HanfuPay orders count toward revenue. Enter both keys again.",
            )}
          </p>
        )}
        <div className="hanfu-hint">
          <LockKeyhole />
          {l(
            "密钥由服务器加密保存，保存后不再显示。",
            "Keys are encrypted on the server and won’t be shown again.",
          )}
        </div>
        {tested && (
          <div className="hanfu-hint success" role="status">
            <CheckCircle2 />
            {l(
              "已验证商户和订单读取权限，尚未保存。",
              "Merchant and order access verified. Settings are not saved yet.",
            )}
          </div>
        )}
        <ErrorLine text={task.error} />
        <div className="actions">
          <button className="btn" type="submit" value="test" disabled={task.busy}>
            {task.busy && action === "test" && <Spinner />}
            {l("测试连接", "Test connection")}
          </button>
          <button className="btn primary" type="submit" value="save" disabled={task.busy}>
            {task.busy && action === "save" && <Spinner />}
            {l("保存并同步", "Save and sync")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
