import { useState } from "react";
import { ArrowRight, Check, KeyRound, LogOut, Moon, RefreshCw, Sun, UsersRound } from "lucide-react";
import { apiClient } from "../api/client";
import { useDisplayCurrency } from "../lib/displayCurrency";
import { dateLabel } from "../lib/format";
import { getBrowserTimeZone, useI18n } from "../lib/i18n";
import { href, useWorkspace } from "../lib/workspace";
import { Avatar, Confirm, CopyButton, Heading } from "../ui/common";
import "../styles/workspace.css";

export default function SettingsPage() {
  const { user, admin, issuedKey, setIssuedKey, logout, theme, changeTheme, notify, updateUser } = useWorkspace();
  const { l, locale, setLocale, te, intlLocale } = useI18n();
  const { displayCurrency, setDisplayCurrency, supportedDisplayCurrencies } = useDisplayCurrency();
  const [confirm, setConfirm] = useState(false);
  return (
    <>
      <Heading
        title={l("账户设置", "Account settings")}
        detail={l("管理个人偏好和 API 访问。", "Manage your preferences and API access.")}
      />
      <div className="preferences">
        <div className="stack">
          <section className="card pad profile">
            <Avatar name={user.name} />
            <h2>{user.name}</h2>
            <p className="muted">{user.email}</p>
            <span className="badge green">{te("role", user.role)}</span>
            <dl className="facts">
              <div>
                <dt>{l("加入时间", "Joined")}</dt>
                <dd>{dateLabel(user.createdAt, intlLocale)}</dd>
              </div>
              <div>
                <dt>{l("本地时区", "Time zone")}</dt>
                <dd>{getBrowserTimeZone()}</dd>
              </div>
            </dl>
            <button type="button" className="btn" onClick={logout}>
              <LogOut />
              {l("退出登录", "Sign out")}
            </button>
          </section>
          {admin && (
            <a className="card pad row metric-source" href={href("users")}>
              <UsersRound />
              {l("用户管理", "Manage users")}
              <ArrowRight />
            </a>
          )}
        </div>
        <div className="stack choices">
          <section className="card pad">
            <h2>{l("显示偏好", "Appearance")}</h2>
            <div className="pair schemes">
              {(["light", "dark"] as const).map((key) => (
                <button key={key} aria-pressed={theme === key} onClick={() => changeTheme(key)}>
                  <img alt="" src={key === "light" ? "/first-light.webp" : "/night-watch.webp"} />
                  <span className="row">
                    {key === "light" ? (
                      <>
                        <Sun />
                        {l("浅色", "Light")}
                      </>
                    ) : (
                      <>
                        <Moon />
                        {l("深色", "Dark")}
                      </>
                    )}
                    {key === theme && <Check />}
                  </span>
                </button>
              ))}
            </div>
            <div className="between preference">
              <div>
                <h3>{l("界面语言", "Language")}</h3>
              </div>
              <div className="switch">
                <button aria-pressed={locale === "zh"} onClick={() => setLocale("zh")}>
                  中文
                </button>
                <button aria-pressed={locale === "en"} onClick={() => setLocale("en")}>
                  English
                </button>
              </div>
            </div>
            <div className="between preference">
              <div>
                <h3>{l("显示币种", "Display currency")}</h3>
                <p className="small">
                  {l("切换显示币种不会更改原始记录。", "Original payment amounts are preserved.")}
                </p>
              </div>
              <div className="switch">
                {supportedDisplayCurrencies.map((code) => (
                  <button
                    key={code}
                    aria-pressed={code === displayCurrency}
                    onClick={() => setDisplayCurrency(code)}
                  >
                    {code}
                  </button>
                ))}
              </div>
            </div>
          </section>
          <section className="card pad keys">
            <div className="between">
              <h2 className="row">
                <KeyRound />
                {l("API 密钥", "API key")}
              </h2>
              <span className="badge">{te("scope", user.apiKeyScope)}</span>
            </div>
            {issuedKey ? (
              <>
                <p className="explain">
                  {l(
                    "完整密钥仅在本次会话中提供。请复制并妥善保管，关闭后无法再次查看。",
                    "Copy and store this key now. You cannot view it again after dismissing it or reloading.",
                  )}
                </p>
                <div className="key-value">
                  <code>{issuedKey}</code>
                  <CopyButton value={issuedKey} />
                </div>
                <button className="btn primary" onClick={() => setIssuedKey()}>
                  {l("已保存，隐藏密钥", "Saved, hide key")}
                </button>
              </>
            ) : (
              <>
                <p className="explain">
                  {l(
                    "仅显示密钥前缀。若遗失完整密钥，可重新生成。",
                    "Only the prefix is visible. Generate a new key if you lose the original.",
                  )}
                </p>
                <div className="key-value">
                  <code>{user.apiKeyPrefix}••••••••••••</code>
                  <button className="btn compact" onClick={() => setConfirm(true)}>
                    <RefreshCw />
                    {l("重新生成", "Rotate key")}
                  </button>
                </div>
              </>
            )}
          </section>
        </div>
      </div>
      {confirm && (
        <Confirm
          close={() => setConfirm(false)}
          title={l("重新生成 API 密钥？", "Rotate API key?")}
          confirm={l("重新生成", "Rotate key")}
          action={async () => {
            const response = await apiClient.rotateApiKey();
            updateUser(response.user);
            setIssuedKey(response.apiKey);
            notify(l("新密钥已生成，请妥善保存。", "Your new key is ready to copy."));
          }}
        >
          {l(
            "原密钥会立即失效。使用该密钥的服务必须更换密钥才能继续工作。",
            "The current key will stop working immediately. Update every integration that uses it.",
          )}
        </Confirm>
      )}
    </>
  );
}
