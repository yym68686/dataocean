import { useEffect, useId, useRef, useState, type ReactNode, type ButtonHTMLAttributes } from "react";
import {
  ArrowLeft,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Copy,
  Coins,
  CreditCard,
  Database,
  FilePenLine,
  Globe2,
  HandCoins,
  Inbox,
  Layers3,
  LoaderCircle,
  Microchip,
  Moon,
  Orbit,
  PencilLine,
  Radio,
  Search,
  Sun,
  Wallet,
  Waves,
  X,
  type LucideIcon,
} from "lucide-react";
import { describeIssue } from "../lib/coverage";
import { useI18n } from "../lib/i18n";
import { useDisplayCurrency } from "../lib/displayCurrency";
import { useTask } from "../lib/workspace";
import type { ThemeMode } from "../domain/types";

export function Brand() {
  return (
    <span className="brand">
      <img src="/tide.svg" width="35" height="35" alt="" />
      DataOcean
    </span>
  );
}

export function IconButton({
  label,
  className = "",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <button type="button" className={`icon ${className}`} aria-label={label} title={label} {...rest} />;
}

export function ThemeButton({ theme, toggle }: { theme: ThemeMode; toggle: () => void }) {
  const { l } = useI18n();
  return (
    <IconButton
      label={theme === "light" ? l("深色模式", "Dark mode") : l("浅色模式", "Light mode")}
      onClick={toggle}
    >
      {theme === "dark" ? <Sun /> : <Moon />}
    </IconButton>
  );
}

export function LanguageButton() {
  const { toggleLocale, l } = useI18n();
  return (
    <button className="btn quiet" type="button" onClick={toggleLocale}>
      <Globe2 />
      {l("English", "中文")}
    </button>
  );
}

export function Currency() {
  const { displayCurrency, toggleDisplayCurrency } = useDisplayCurrency();
  const { l } = useI18n();
  const label = l("切换显示币种", "Switch currency");
  return (
    <button className="btn currency" type="button" title={label} aria-label={label} onClick={toggleDisplayCurrency}>
      <span>{displayCurrency === "USD" ? "$" : "¥"}</span>
      {displayCurrency}
    </button>
  );
}

export function Modal({
  title,
  children,
  close,
  wide = false,
  busy = false,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  wide?: boolean;
  busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    const focus = dialog.querySelector<HTMLElement>("[data-autofocus]");
    focus?.focus();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      className={wide ? "modal wide" : "modal"}
      ref={ref}
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) close();
      }}
      onClick={(event) => {
        if (event.target === ref.current && !busy) close();
      }}
    >
      <div className="modal-body">
        <header>
          <h2 id={id}>{title}</h2>
          <CloseButton close={close} disabled={busy} />
        </header>
        {children}
      </div>
    </dialog>
  );
}

function CloseButton({ close, disabled }: { close: () => void; disabled: boolean }) {
  const { l } = useI18n();
  return (
    <IconButton label={l("关闭", "Close")} onClick={close} disabled={disabled}>
      <X />
    </IconButton>
  );
}

export function Confirm({
  title,
  children,
  action,
  close,
  confirm,
}: {
  title: string;
  children: ReactNode;
  action: () => Promise<void>;
  close: () => void;
  confirm?: string;
}) {
  const { l } = useI18n();
  const task = useTask();
  return (
    <Modal title={title} close={close} busy={task.busy}>
      <p className="explain">{children}</p>
      <ErrorLine text={task.error} />
      <div className="actions">
        <button className="btn" onClick={close} disabled={task.busy}>
          {l("取消", "Cancel")}
        </button>
        <button
          className="btn danger"
          disabled={task.busy}
          onClick={() =>
            void task.run(async () => {
              await action();
              close();
            })
          }
        >
          {task.busy && <Spinner />}
          {confirm ?? l("确认删除", "Delete")}
        </button>
      </div>
    </Modal>
  );
}

export function Heading({
  title,
  detail,
  actions,
  back,
  children,
}: {
  title: ReactNode;
  detail?: ReactNode;
  actions?: ReactNode;
  back?: { label: string; href: string };
  children?: ReactNode;
}) {
  return (
    <header className="heading">
      {back && (
        <a href={back.href} className="back">
          <ArrowLeft />
          {back.label}
        </a>
      )}
      <div className="heading-row">
        <div className="heading-text">
          <h1>{title}</h1>
          {detail && <div className="subline">{detail}</div>}
        </div>
        {actions && <div className="tools">{actions}</div>}
      </div>
      {children}
    </header>
  );
}

export function SearchField({
  value,
  change,
  placeholder,
}: {
  value: string;
  change: (s: string) => void;
  placeholder: string;
}) {
  const { l } = useI18n();
  return (
    <div className="search-box">
      <Search />
      <input
        type="search"
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        onChange={(e) => change(e.target.value)}
      />
      {value && (
        <IconButton label={l("清空", "Clear")} onClick={() => change("")}>
          <X />
        </IconButton>
      )}
    </div>
  );
}

export function Select({
  value,
  change,
  label,
  items,
}: {
  value: string;
  change: (s: string) => void;
  label: string;
  items: { value: string; label: string }[];
}) {
  return (
    <label className="select">
      <select aria-label={label} value={value} onChange={(e) => change(e.target.value)}>
        {items.map((item) => (
          <option key={item.value} value={item.value}>
            {item.label}
          </option>
        ))}
      </select>
      <ChevronDown />
    </label>
  );
}

export function ErrorLine({ text }: { text?: string }) {
  const { locale } = useI18n();
  return text ? (
    <div className="error-line" role="alert" title={text}>
      <CircleAlert />
      {describeIssue(text, locale === "zh")}
    </div>
  ) : null;
}

export function Spinner() {
  return <LoaderCircle className="spin" aria-hidden="true" />;
}

export function Busy() {
  const { l } = useI18n();
  return (
    <div className="busy" role="status">
      <Spinner />
      {l("加载中…", "Loading…")}
    </div>
  );
}

export function Empty({
  title,
  note,
  retry,
  icon: Glyph = Inbox,
  children,
}: {
  title?: string;
  note?: string;
  retry?: () => void;
  icon?: LucideIcon;
  children?: ReactNode;
}) {
  const { l, locale } = useI18n();
  return (
    <div className="empty">
      <span className="empty-mark">{retry ? <CircleAlert /> : <Glyph />}</span>
      <h3>{title || (retry ? l("加载失败", "Couldn’t load data") : l("暂无数据", "No data yet"))}</h3>
      {note && <p title={note}>{describeIssue(note, locale === "zh")}</p>}
      {retry && (
        <button type="button" className="btn" onClick={retry}>
          {l("重试", "Retry")}
        </button>
      )}
      {children}
    </div>
  );
}

export function CopyButton({ value }: { value: string }) {
  const { l } = useI18n();
  const [state, setState] = useState<"ready" | "ok" | "fail">("ready");
  useEffect(() => {
    if (state === "ready") return;
    const timer = setTimeout(() => setState("ready"), 2200);
    return () => clearTimeout(timer);
  }, [state]);
  return (
    <button
      type="button"
      className="btn compact"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setState("ok");
        } catch {
          setState("fail");
        }
      }}
    >
      {state === "ok" ? <CheckCheck /> : <Copy />}
      {state === "ready"
        ? l("复制", "Copy")
        : state === "ok"
          ? l("已复制", "Copied")
          : l("请手动复制", "Copy manually")}
    </button>
  );
}

export function Pagination({
  count,
  page,
  size,
  onPage,
}: {
  count: number;
  page: number;
  size: number;
  onPage: (p: number) => void;
}) {
  const { l } = useI18n();
  const pages = Math.ceil(count / size);
  if (pages <= 1) return null;
  return (
    <div className="pager">
      <span>
        {page * size + 1} – {Math.min((page + 1) * size, count)} / {count}
      </span>
      <IconButton label={l("上一页", "Previous page")} disabled={!page} onClick={() => onPage(page - 1)}>
        <ChevronLeft />
      </IconButton>
      <span>
        {page + 1} / {pages}
      </span>
      <IconButton label={l("下一页", "Next page")} disabled={page + 1 >= pages} onClick={() => onPage(page + 1)}>
        <ChevronRight />
      </IconButton>
    </div>
  );
}

const marks: Record<string, LucideIcon> = {
  zhupay: Wallet,
  yizhifu: HandCoins,
  hanfupay: CreditCard,
  morlane: Coins,
  manual: PencilLine,
  creem: Orbit,
  sub2api: Radio,
  nl2pcb: Microchip,
  analytics: Globe2,
  aggregate: Layers3,
  csv: FilePenLine,
  webhook: Waves,
};
export function Mark({ kind }: { kind: string }) {
  const id = kind.toLowerCase();
  const Glyph = marks[id] ?? Database;
  return (
    <span className="mark" data-kind={id}>
      <Glyph />
    </span>
  );
}

export function Avatar({ name }: { name: string }) {
  return <span className="avatar">{name.trim().slice(0, 2).toUpperCase() || "DO"}</span>;
}

export function Save({ busy, label }: { busy: boolean; label?: string }) {
  const { l } = useI18n();
  return (
    <button className="btn primary" type="submit" disabled={busy}>
      {busy ? <Spinner /> : <Check />}
      {label ?? l("保存", "Save")}
    </button>
  );
}

export function Caution({ messages = [] }: { messages?: string[] }) {
  const { l, locale } = useI18n();
  const [open, setOpen] = useState(false);
  if (!messages.length) return null;
  const issues = [...new Set(messages.map((m) => describeIssue(m, locale === "zh")))];
  return (
    <>
      <button className="quality" type="button" onClick={() => setOpen(true)} title={issues.join("\n")}>
        <CircleAlert />
        {l("部分数据", "Partial")}
      </button>
      {open && (
        <Modal title={l("数据说明", "Data coverage")} close={() => setOpen(false)}>
          <p className="explain">
            {l(
              "暂时无法获取或换算下列数据。当前结果仅包含可用记录。",
              "The current result covers available records. Some sources or conversions are unavailable.",
            )}
          </p>
          <ul className="warnings">
            {issues.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
          <details className="spec">
            <summary>{l("原始诊断信息", "Technical details")}</summary>
            <pre>{[...new Set(messages)].join("\n\n")}</pre>
          </details>
        </Modal>
      )}
    </>
  );
}
