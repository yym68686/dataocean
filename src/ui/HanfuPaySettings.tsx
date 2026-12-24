import { useState, type FormEvent } from "react";
import { CheckCircle2, LockKeyhole } from "lucide-react";
import {
  apiClient,
  type HanfuPayAuthMode,
  type HanfuPayStatus,
  type HanfuPaySettings as Settings,
} from "../api/client";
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
  const [authMode, setMode] = useState<HanfuPayAuthMode>(status.authMode ?? "rsa");
  const [action, setAction] = useState<"test" | "save">();
  const [tested, setTested] = useState<number>();
  const rsa = authMode === "rsa";
  const switching = status.configured && pid.trim() !== status.pid;
  const reuse = status.configured && !switching && authMode === status.authMode;
  const placeholder = reuse
    ? l("留空沿用已保存的密钥", "Leave blank to keep the saved key")
    : rsa
      ? l("粘贴 PEM 或 Base64 密钥", "Paste a PEM or Base64 key")
      : l("填写 32 位商户密钥", "Enter the 32-character key");

  function clearFeedback() {
    setTested(undefined);
    task.setError("");
  }

  function choose(mode: HanfuPayAuthMode) {
    setMode(mode);
    clearFeedback();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const test = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "test";
    const fields = new FormData(form);
    const input: Settings = {
      pid: pid.trim(),
      revision: status.revision,
      syncEnabled: fields.has("syncEnabled"),
      ...(authMode === "rsa"
        ? {
            authMode,
            merchantPrivateKey: String(fields.get("merchantPrivateKey") ?? ""),
            platformPublicKey: String(fields.get("platformPublicKey") ?? ""),
          }
        : {
            authMode,
            merchantKey: String(fields.get("merchantKey") ?? ""),
          }),
    };
    setAction(test ? "test" : "save");
    setTested(undefined);
    void task.run(async () => {
      if (test) {
        const result = await apiClient.testHanfuPay(input);
        setTested(result.firstPageCount);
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
      <form className="fields connector-settings" autoComplete="off" onSubmit={submit} onInput={clearFeedback}>
        <div className="switch" role="group" aria-label={l("接口版本", "API version")}>
          <button type="button" disabled={task.busy} aria-pressed={rsa} onClick={() => choose("rsa")}>
            V2 · RSA
          </button>
          <button
            type="button"
            disabled={task.busy}
            aria-pressed={!rsa}
            onClick={() => choose(rsa ? (status.authMode === "md5-query" ? "md5-query" : "md5") : authMode)}
          >
            V1 · MD5
          </button>
        </div>
        <p className="explain">
          {rsa
            ? l(
                "使用商户私钥和平台公钥查询商户资料与订单。如商户已启用兼容模式，也可选择 V1。",
                "Read merchant details and orders with RSA keys. V1 is also available for accounts in compatibility mode.",
              )
            : l(
                "在汉付「账户中心 → API 信息」查看 MD5 密钥。仅适用于已启用兼容模式的商户。DataOcean 只查订单。",
                "Find the MD5 key under Account → API information. Requires compatibility mode. DataOcean only reads orders.",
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
        {rsa ? (
          <>
            <label key="rsa">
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
          </>
        ) : (
          <>
            <label key="md5">
              {l("MD5 商户密钥", "MD5 merchant key")}
              <input
                type="password"
                name="merchantKey"
                autoComplete="new-password"
                spellCheck={false}
                autoCapitalize="none"
                maxLength={128}
                disabled={task.busy}
                required={!reuse}
                placeholder={placeholder}
              />
            </label>
            <div className="field">
              <label className="connector-auto">
                <input
                  type="checkbox"
                  checked={authMode === "md5-query"}
                  disabled={task.busy}
                  onChange={(event) => choose(event.target.checked ? "md5-query" : "md5")}
                />
                {l("按 V1 文档使用查询参数", "Use V1 query parameters")}
              </label>
              <small className="connector-hint">
                {authMode === "md5-query"
                  ? l(
                      "密钥将随 HTTPS 查询地址发送至汉付，可能被对方的访问日志记录。",
                      "The HTTPS request URL contains the key and may be logged by HanfuPay.",
                    )
                  : l(
                      "默认通过请求体传递密钥。仅在汉付拒绝时再勾选。",
                      "The key is sent in the request body by default. Enable only if HanfuPay rejects it.",
                    )}
              </small>
            </div>
          </>
        )}
        <label className="connector-auto">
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
              "切换商户后，总收入只统计新商户的汉付订单。请重新填写密钥。",
              "After switching, only the new merchant’s HanfuPay orders count toward revenue. Enter the new credentials.",
            )}
          </p>
        )}
        <div className="connector-hint">
          <LockKeyhole />
          {l(
            "密钥由服务器加密保存，保存后不再显示。",
            "Keys are encrypted on the server and won’t be shown again.",
          )}
        </div>
        {tested !== undefined && (
          <div className="connector-hint success" role="status">
            <CheckCircle2 />
            {l(
              `已连接，首页读取到 ${tested} 笔订单。尚未保存。`,
              `Connected. Read ${tested} orders on the first page. Settings are not saved yet.`,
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
