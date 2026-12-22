import { createContext, useContext, useEffect, useRef, useState } from "react";
import type { AppData, AuthUser, ThemeMode } from "../domain/types";

export type Section =
  "overview" | "sources" | "metrics" | "alerts" | "templates" | "account" | "users" | "ledger" | "acquisition";
export const href = (section: Section, ...parts: string[]) =>
  "#/" + [section, ...parts.map(encodeURIComponent)].join("/");

export function readRoute() {
  const [section, ...parts] = location.hash.replace(/^#\/?/, "").split("/");
  return {
    section: (section || "overview") as Section,
    parts: parts.map((part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return "";
      }
    }),
  };
}

export const Workspace = createContext<{
  data: AppData;
  user: AuthUser;
  admin: boolean;
  issuedKey?: string;
  updateUser: (user: AuthUser) => void;
  setIssuedKey: (key?: string) => void;
  theme: ThemeMode;
  changeTheme: (theme: ThemeMode) => void;
  logout: () => void;
  reload: () => Promise<void>;
  refresh: () => void;
  revision: number;
  notify: (message: string) => void;
  route: ReturnType<typeof readRoute>;
} | null>(null);

export function useWorkspace() {
  const context = useContext(Workspace);
  if (!context) throw new Error("Missing workspace");
  return context;
}

export const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function useResource<T>(load: () => Promise<T>, key = "") {
  const current = useRef(load);
  current.current = load;
  const [sequence, setSequence] = useState(0);
  const [state, setState] = useState<{ key: string; value?: T; error?: string; loading: boolean }>({
    key,
    loading: true,
  });
  useEffect(() => {
    let ignore = false;
    setState((s) => ({ key, value: s.key === key ? s.value : undefined, loading: true }));
    const timer = window.setTimeout(() => {
      current.current().then(
        (value) => {
          if (!ignore) setState({ key, value, loading: false });
        },
        (error) => {
          if (!ignore) setState({ key, error: errorMessage(error), loading: false });
        },
      );
    }, 0);
    return () => {
      ignore = true;
      clearTimeout(timer);
    };
  }, [key, sequence]);
  return {
    value: state.key === key ? state.value : undefined,
    error: state.key === key ? state.error : undefined,
    loading: state.loading || state.key !== key,
    reload: () => setSequence((n) => n + 1),
  };
}

export function useTask() {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  return { run, busy, error, setError };
}
