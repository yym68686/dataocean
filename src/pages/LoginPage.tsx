import { useRef, useState } from "react";
import { ArrowRight, Eye, EyeOff, LockKeyhole, Mail, UserRound } from "lucide-react";
import { apiClient, ApiError, type AuthResponse } from "../api/client";
import { useI18n } from "../lib/i18n";
import { useResource, useTask } from "../lib/workspace";
import { Brand, ErrorLine, IconButton, LanguageButton, Spinner, ThemeButton } from "../ui/common";
import type { ThemeMode } from "../domain/types";
import "../styles/login.css";

export default function LoginPage({
  theme,
  toggle,
  authenticated,
  expired,
}: {
  theme: ThemeMode;
  toggle: () => void;
  authenticated: (result: AuthResponse) => void;
  expired: boolean;
}) {
  const { l } = useI18n();
  const [create, setCreate] = useState(false);
  const [visible, setVisible] = useState(false);
  const emailField = useRef<HTMLInputElement>(null);
  const task = useTask();
  const health = useResource(() => apiClient.health());
  const ok = health.value?.ok;
  return (
    <main className="gate">
      <section className="gate-content">
        <header>
          <Brand />
          <div className="tools">
            <LanguageButton />
            <ThemeButton theme={theme} toggle={toggle} />
          </div>
        </header>
        <div className="gate-center">
          <form
            className="gate-form"
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              const email = String(data.get("email")).trim();
              const password = String(data.get("password"));
              void task.run(async () => {
                try {
                  authenticated(
                    create
                      ? await apiClient.register({
                          email,
                          password,
                          name: String(data.get("name")).trim() || undefined,
                        })
                      : await apiClient.login({ email, password }),
                  );
                } catch (error) {
                  if (error instanceof ApiError && error.status === 401)
                    throw new Error(l("邮箱或密码不正确，请重新输入。", "Check your email and password."));
                  if (error instanceof ApiError && error.status === 409)
                    throw new Error(l("邮箱已注册，请直接登录。", "This email is registered. Please sign in."));
                  if (error instanceof ApiError && error.status === 400)
                    throw new Error(
                      l(
                        "请输入有效的邮箱和至少 8 位密码。",
                        "Enter a valid email and at least 8 password characters.",
                      ),
                    );
                  throw new Error(
                    l("暂时无法连接服务，请稍后重试。", "Service unavailable. Please try again shortly."),
                  );
                }
              });
            }}
          >
            <h1>{create ? l("创建账号", "Create account") : l("欢迎回来", "Welcome back")}</h1>
            <p>
              {create
                ? l("使用邮箱创建你的 DataOcean 账号", "Use your email to join DataOcean.")
                : l("登录你的 DataOcean 工作区", "Sign in to your DataOcean workspace.")}
            </p>
            {expired && !create && (
              <p className="expired">
                {l("登录已过期，请重新登录。", "Your session expired. Please sign in again.")}
              </p>
            )}
            <div className="gate-fields">
              {create && (
                <label>
                  {l("姓名", "Name")}
                  <div className="input-icon">
                    <UserRound />
                    <input
                      name="name"
                      autoComplete="name"
                      placeholder={l("你的姓名（选填）", "Your name (optional)")}
                      maxLength={80}
                    />
                  </div>
                </label>
              )}
              <label>
                {l("邮箱", "Email address")}
                <div className="input-icon">
                  <Mail />
                  <input
                    ref={emailField}
                    name="email"
                    type="email"
                    autoComplete="email"
                    placeholder="you@example.com"
                    required
                  />
                </div>
              </label>
              <label>
                {l("密码", "Password")}
                <div className="input-icon">
                  <LockKeyhole />
                  <input
                    name="password"
                    type={visible ? "text" : "password"}
                    autoComplete={create ? "new-password" : "current-password"}
                    minLength={8}
                    required
                    placeholder={create ? l("至少 8 位", "At least 8 characters") : l("输入密码", "Enter password")}
                  />
                  <IconButton
                    label={visible ? l("隐藏密码", "Hide password") : l("显示密码", "Show password")}
                    onClick={() => setVisible(!visible)}
                  >
                    {visible ? <EyeOff /> : <Eye />}
                  </IconButton>
                </div>
              </label>
              <ErrorLine text={task.error} />
              <button type="submit" className="btn primary gate-submit" disabled={task.busy}>
                {create ? l("创建账号", "Create account") : l("登录", "Sign in")}
                {task.busy ? <Spinner /> : <ArrowRight />}
              </button>
            </div>
            <div className="gate-switch">
              {create ? l("已有账号？", "Already have an account?") : l("还没有账号？", "New to DataOcean?")}
              <button
                type="button"
                className="link"
                disabled={task.busy}
                onClick={() => {
                  task.setError("");
                  setVisible(false);
                  setCreate(!create);
                  emailField.current?.focus();
                }}
              >
                {create ? l("返回登录", "Sign in") : l("创建账号", "Create account")}
              </button>
            </div>
          </form>
        </div>
        <footer>
          <span>© {new Date().getFullYear()} DataOcean</span>
          <button
            type="button"
            className="connection"
            onClick={health.reload}
            aria-label={l("重新检查服务", "Check service again")}
            disabled={health.loading}
          >
            <i className={health.loading ? "dot idle" : ok ? "dot" : "dot warn"} />
            {health.loading
              ? l("检查中", "Checking")
              : ok
                ? l("服务正常", "Service online")
                : l("重新连接", "Reconnect")}
          </button>
        </footer>
      </section>
      <aside className="seascape" aria-hidden="true">
        <img src={theme === "light" ? "/first-light.webp" : "/night-watch.webp"} alt="" fetchPriority="high" />
      </aside>
    </main>
  );
}
