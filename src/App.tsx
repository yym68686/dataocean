import { Component, lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowUpRight,
  Bell,
  BookOpenText,
  Check,
  ChevronDown,
  CircleUserRound,
  Database,
  Gauge,
  Layers3,
  LayoutDashboard,
  LogOut,
  Menu,
  MonitorCog,
  Search,
  Settings2,
  TrendingUp,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import {
  apiClient,
  ApiError,
  clearStoredToken,
  getStoredToken,
  setStoredToken,
  type AuthResponse,
} from "./api/client";
import type { AppData, AuthUser, ThemeMode } from "./domain/types";
import { clearPanelQueryCache, invalidatePanelQueries } from "./hooks/usePanelQuery";
import { useDisplayCurrency } from "./lib/displayCurrency";
import { useI18n } from "./lib/i18n";
import { href, readRoute, useWorkspace, Workspace, type Section } from "./lib/workspace";
import { Avatar, Brand, Busy, Currency, Empty, IconButton, LanguageButton, Modal, ThemeButton } from "./ui/common";
import LoginPage from "./pages/LoginPage";

const DashboardPage = lazy(() => import("./pages/DashboardPage"));
const DataSourcesPage = lazy(() => import("./pages/DataSourcesPage"));
const MetricsPage = lazy(() => import("./pages/MetricsPage"));
const AdminUsersPage = lazy(() => import("./pages/AdminUsersPage"));
const SettingsPage = lazy(() => import("./pages/SettingsPage"));
const ManualRevenuePage = lazy(() => import("./pages/ManualRevenuePage"));
const AlertsPage = lazy(() => import("./pages/AlertsPage"));
const TemplatesPage = lazy(() => import("./pages/TemplatesPage"));
const AcquisitionPage = lazy(() => import("./pages/AcquisitionPage"));

type Session = { user: AuthUser; data: AppData };

export default function App() {
  const { l } = useI18n();
  const { refreshCurrencySettings } = useDisplayCurrency();
  const [theme, changeTheme] = useState<ThemeMode>(() =>
    document.documentElement.dataset.theme === "dark" ? "dark" : "light",
  );
  const [route, setRoute] = useState(readRoute);
  const [session, setSession] = useState<Session | null>();
  const [issuedKey, setIssuedKey] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [expired, setExpired] = useState(false);
  const [error, setError] = useState<false | "boot" | "saved">(false);
  const [notice, notify] = useState("");
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => {
    invalidatePanelQueries();
    setRevision((n) => n + 1);
  }, []);
  const signOut = useCallback((expired: boolean) => {
    clearStoredToken();
    clearPanelQueryCache();
    setIssuedKey(undefined);
    setExpired(expired);
    setError(false);
    setSession(null);
    notify("");
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("dataocean-theme", theme);
  }, [theme]);

  useEffect(() => {
    const navigate = () => {
      setRoute(readRoute());
      window.scrollTo(0, 0);
    };
    const handleExpired = () => signOut(true);
    const handleStorage = (event: StorageEvent) => {
      if (event.key === "dataocean-session-token" || !event.key) window.location.reload();
    };
    window.addEventListener("hashchange", navigate);
    window.addEventListener("dataocean:expired", handleExpired);
    window.addEventListener("storage", handleStorage);
    return () => {
      window.removeEventListener("hashchange", navigate);
      window.removeEventListener("dataocean:expired", handleExpired);
      window.removeEventListener("storage", handleStorage);
    };
  }, [signOut]);

  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => notify(""), 3600);
    return () => clearTimeout(id);
  }, [notice]);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setSession(null);
      return;
    }
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const [{ user }, data] = await Promise.all([apiClient.me(), apiClient.getState()]);
        if (active && token === getStoredToken()) {
          setSession({ data, user });
          void refreshCurrencySettings().catch(() =>
            notify(l("汇率加载失败，保留原币种", "Couldn’t load rates. Showing original currencies.")),
          );
        }
      } catch (err) {
        if (!active) return;
        if (err instanceof ApiError && err.status === 401) signOut(true);
        else setError("boot");
      }
    }, 0);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [attempt, refreshCurrencySettings, signOut]);

  function authenticated(response: AuthResponse) {
    setStoredToken(response.token);
    clearPanelQueryCache();
    setIssuedKey(response.apiKey);
    if (response.apiKey) location.hash = href("account");
    setExpired(false);
    setSession(undefined);
    setAttempt((n) => n + 1);
  }

  async function reload() {
    const token = getStoredToken();
    // A write has already succeeded. If the snapshot read fails, retry only
    // that read, never present the original form for resubmission.
    try {
      const data = await apiClient.getState();
      if (token && token === getStoredToken()) setSession((current) => current && { ...current, data });
    } catch {
      if (token && token === getStoredToken()) {
        setError("saved");
        setSession(undefined);
      }
    }
  }

  function logout() {
    void apiClient.logout().catch(() => {});
    signOut(false);
    location.hash = href("overview");
  }

  if (session === undefined)
    return (
      <main className="restore">
        <Brand />
        {error ? (
          <>
            <Empty
              title={
                error === "saved"
                  ? l("已保存，未能刷新工作区", "Saved, but the workspace could not refresh")
                  : l("暂时无法打开工作区", "Workspace unavailable")
              }
              retry={() => {
                setError(false);
                setAttempt((n) => n + 1);
              }}
            />
            <button className="link" onClick={logout}>
              {l("返回登录", "Return to sign in")}
            </button>
          </>
        ) : (
          <Busy />
        )}
      </main>
    );
  if (!session)
    return (
      <LoginPage
        theme={theme}
        toggle={() => changeTheme(theme === "light" ? "dark" : "light")}
        authenticated={authenticated}
        expired={expired}
      />
    );

  return (
    <Workspace.Provider
      value={{
        ...session,
        route,
        admin: session.user.role === "admin",
        issuedKey,
        setIssuedKey,
        reload,
        logout,
        notify,
        refresh,
        revision,
        theme,
        changeTheme,
        updateUser: (user) => setSession((s) => (s && s.user.id === user.id ? { ...s, user } : s)),
      }}
    >
      <Navigation />
      <main className="wrap page" id="workspace" tabIndex={-1}>
        <PageBoundary key={route.section + JSON.stringify(route.parts)} fallback={<Failure />}>
          <Suspense fallback={<Busy />}>
            <CurrentPage />
          </Suspense>
        </PageBoundary>
      </main>
      {notice && (
        <div role="status" className="toast">
          <Check />
          {notice}
        </div>
      )}
    </Workspace.Provider>
  );
}

function Failure() {
  const { l } = useI18n();
  return <Empty title={l("此页面无法加载", "This page could not load")} retry={() => location.reload()} />;
}

class PageBoundary extends Component<{ children: ReactNode; fallback: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function CurrentPage() {
  const { admin, route } = useWorkspace();
  const { l } = useI18n();
  switch (route.section) {
    case "overview":
      return <DashboardPage />;
    case "ledger":
      return <ManualRevenuePage />;
    case "sources":
      return <DataSourcesPage />;
    case "metrics":
      return <MetricsPage />;
    case "alerts":
      return <AlertsPage />;
    case "templates":
      return <TemplatesPage />;
    case "account":
      return <SettingsPage />;
    case "users":
      if (admin) return <AdminUsersPage />;
      break;
    case "acquisition":
      if (admin) return <AcquisitionPage />;
      break;
  }
  return (
    <Empty title={l("页面不存在或无访问权限", "Page unavailable")}>
      <a className="btn" href={href("overview")}>
        {l("返回概览", "Back to overview")}
      </a>
    </Empty>
  );
}

type LinkItem = { id: Section; label: string; icon: LucideIcon };
function Navigation() {
  const { user, route, admin, theme, changeTheme, logout, data } = useWorkspace();
  const { l, tx, te } = useI18n();
  const [menu, setMenu] = useState<"account" | "more" | "search" | "mobile" | null>(null);
  const nav = useRef<HTMLElement>(null);
  const close = () => setMenu(null);
  const primary: LinkItem[] = [
    { id: "overview", label: l("概览", "Overview"), icon: LayoutDashboard },
    { id: "ledger", label: l("手动收入", "Ledger"), icon: Wallet },
    { id: "sources", label: l("数据源", "Sources"), icon: Database },
    { id: "metrics", label: l("指标库", "Metrics"), icon: Gauge },
  ];
  const extra: LinkItem[] = [
    { id: "alerts", label: l("告警规则", "Alerts"), icon: Bell },
    { id: "templates", label: l("看板模板", "Templates"), icon: Layers3 },
  ];
  if (admin) extra.unshift({ id: "acquisition", label: l("获客分析", "Acquisition"), icon: TrendingUp });
  const account: LinkItem[] = [{ id: "account", label: l("账户设置", "Settings"), icon: Settings2 }];
  if (admin) account.push({ id: "users", label: l("用户管理", "Users"), icon: Users });
  const pages = [...primary, ...extra, ...account];
  const active = pages.find((item) => item.id === route.section);
  useEffect(() => {
    document.title = (active?.label ?? "Workspace") + " · DataOcean";
  }, [active?.label]);
  useEffect(() => {
    setMenu(null);
  }, [route]);
  useEffect(() => {
    function outside(e: PointerEvent) {
      if (!nav.current?.contains(e.target as Node)) setMenu(null);
    }
    function keys(e: KeyboardEvent) {
      if (e.key === "Escape" && !document.querySelector("dialog[open]")) setMenu(null);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k" && !document.querySelector("dialog[open]")) {
        e.preventDefault();
        setMenu("search");
      }
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", keys);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", keys);
    };
  }, []);
  const itemLink = ({ id, label, icon: Glyph }: LinkItem) => (
    <a key={id} href={href(id)} onClick={close} aria-current={route.section === id ? "page" : undefined}>
      <Glyph />
      {label}
    </a>
  );
  const signOut = (
    <button type="button" onClick={logout}>
      <LogOut />
      {l("退出登录", "Sign out")}
    </button>
  );
  return (
    <header className="masthead" ref={nav}>
      <a
        href="#workspace"
        className="skip"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById("workspace")?.focus();
          window.scrollTo(0, 0);
        }}
      >
        {l("跳至内容", "Skip to content")}
      </a>
      <div className="wrap navrow">
        <a href={href("overview")} onClick={close}>
          <Brand />
        </a>
        <nav className="primary-nav" aria-label={l("工作区", "Workspace")}>
          {primary.map(itemLink)}
          <div className="anchor">
            <button
              className="more"
              aria-expanded={menu === "more"}
              data-selected={extra.some((i) => i.id === route.section)}
              onClick={() => setMenu(menu === "more" ? null : "more")}
            >
              {extra.find((i) => i.id === route.section)?.label ?? l("更多", "More")}
              <ChevronDown />
            </button>
            {menu === "more" && <div className="flyout left">{extra.map(itemLink)}</div>}
          </div>
        </nav>
        <div className="nav-actions">
          <IconButton label={l("搜索工作区 (⌘ K)", "Search workspace (⌘ K)")} onClick={() => setMenu("search")}>
            <Search />
          </IconButton>
          <ThemeButton theme={theme} toggle={() => changeTheme(theme === "dark" ? "light" : "dark")} />
          <Currency />
          <div className="anchor account">
            <button
              className="avatar-button"
              aria-label={l("账户菜单", "Account menu")}
              aria-expanded={menu === "account"}
              onClick={() => setMenu(menu === "account" ? null : "account")}
            >
              <Avatar name={user.name} />
              <ChevronDown />
            </button>
            {menu === "account" && (
              <div className="flyout">
                <div className="identity">
                  <strong>
                    {user.name} · {te("role", user.role)}
                  </strong>
                  <small>{user.email}</small>
                </div>
                {account.map(itemLink)}
                <LanguageButton />
                {signOut}
              </div>
            )}
          </div>
          <IconButton
            label={l("导航菜单", "Navigation menu")}
            className="menu-trigger"
            onClick={() => setMenu("mobile")}
          >
            <Menu />
          </IconButton>
        </div>
      </div>
      {menu === "mobile" && (
        <Modal title={l("工作区", "Workspace")} close={close}>
          <nav className="menu-list">
            {pages.map(itemLink)}
            <LanguageButton />
            {signOut}
          </nav>
        </Modal>
      )}
      {menu === "search" && (
        <SearchDialog
          close={close}
          items={[
            ...pages.map((page) => ({
              title: page.label,
              icon: page.icon,
              url: href(page.id),
              tag: l("页面", "Page"),
            })),
            ...(data.dashboards ?? []).map((d) => ({
              title: tx(d.name),
              icon: MonitorCog,
              url: href("overview", d.id),
              tag: l("看板", "Dashboard"),
            })),
            ...data.dataSources.map((s) => ({
              title: tx(s.name),
              icon: Database,
              url: href("sources", s.id),
              tag: l("数据源", "Source"),
            })),
            ...data.metrics.map((m) => ({
              title: tx(m.name),
              icon: BookOpenText,
              url: href("metrics", m.id),
              tag: m.key,
            })),
            ...(admin
              ? []
              : [{ title: user.name, icon: CircleUserRound, url: href("account"), tag: l("账户", "Account") }]),
          ]}
        />
      )}
    </header>
  );
}

function SearchDialog({
  items,
  close,
}: {
  items: { title: string; url: string; icon: LucideIcon; tag: string }[];
  close: () => void;
}) {
  const { l } = useI18n();
  const [term, setTerm] = useState("");
  const matches = items.filter((item) =>
    (item.title + item.tag + item.url).toLowerCase().includes(term.toLowerCase().trim()),
  );
  return (
    <Modal title={l("搜索工作区", "Search workspace")} close={close}>
      <input
        data-autofocus
        aria-label={l("搜索", "Search")}
        placeholder={l("查找页面、看板、数据源或指标…", "Find a page, dashboard, source or metric…")}
        value={term}
        onChange={(e) => setTerm(e.target.value)}
        onKeyDown={(e) => {
          if (!e.nativeEvent.isComposing && e.key === "Enter" && matches.length) {
            location.hash = matches[0].url;
            close();
          }
        }}
      />
      <div className="menu-list search-results">
        {matches.map(({ title, icon: Glyph, url, tag }) => (
          <a href={url} key={url + tag} onClick={close}>
            <Glyph />
            <span>{title}</span>
            <small>{tag}</small>
            <ArrowUpRight />
          </a>
        ))}
        {!matches.length && <Empty title={l("没有匹配结果", "No matches")} />}
      </div>
    </Modal>
  );
}
