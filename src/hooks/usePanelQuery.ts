import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ChartQuerySpec, ChartSpec, QueryResult } from "../domain/types";
import { apiClient } from "../api/client";

type QueryState = {
  result?: QueryResult;
  loading: boolean;
  error?: string;
};

type PanelQueryCacheEntry = {
  result?: QueryResult;
  fetchedAt: number;
  promise?: Promise<QueryResult>;
};

// The active dashboard tracks only the panels it renders, including slow refreshes.
export const PanelActivity = createContext<() => (() => void) | void>(() => undefined);

const PANEL_QUERY_CACHE_LIMIT = 200;
const panelQueryCache = new Map<string, PanelQueryCacheEntry>();

// PostgreSQL jsonb and JS literals may enumerate the same fields differently.
function panelQueryKey({ dataSourceId, metric, timeRange, dimensions, filters = {} }: ChartQuerySpec) {
  const sortedFilters = Object.keys(filters)
    .sort()
    .map((key) => [key, filters[key]]);
  return JSON.stringify([dataSourceId, metric, timeRange, dimensions, sortedFilters]);
}

export function usePanelQuery(panel: ChartSpec, revision = 0) {
  const track = useContext(PanelActivity);
  const [retryIndex, setRetry] = useState(0);
  const panelRef = useRef(panel);
  panelRef.current = panel;
  const refreshInterval = Math.max(5000, panel.query.refreshIntervalMs || 60000);
  const key = useMemo(() => panelQueryKey(panel.query), [panel.query]);
  const [state, setState] = useState<QueryState>(() => getInitialQueryState(key, refreshInterval));

  useEffect(() => {
    if (state.loading) return track();
  }, [state.loading, track]);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;

    const cached = getFreshCachedPanelQuery(key, refreshInterval);
    if (cached) {
      setState({ result: cached.result, loading: false });
      schedule(getNextRefreshDelay(cached.fetchedAt, refreshInterval));
    } else {
      const stale = panelQueryCache.get(key);
      if (stale?.result) {
        setState({ result: stale.result, loading: true });
      } else {
        setState({ loading: true });
      }
      void run();
    }

    function schedule(delay: number) {
      if (cancelled) return;
      timer = window.setTimeout(() => {
        // Another panel may already have refreshed this query while our timer was pending.
        const fresh = getFreshCachedPanelQuery(key, refreshInterval);
        if (fresh) {
          setState({ result: fresh.result, loading: false });
          schedule(getNextRefreshDelay(fresh.fetchedAt, refreshInterval));
        } else void run();
      }, delay);
    }

    async function run() {
      try {
        setState((current) => ({ ...current, loading: true }));
        const result = await fetchPanelQuery(panelRef.current, key);
        if (!cancelled) {
          setState({ result, loading: false });
        }
      } catch (error) {
        if (!cancelled) {
          const previous = panelQueryCache.get(key)?.result;
          setState({
            result: previous && { ...previous, meta: { ...previous.meta, freshness: "stale" } },
            loading: false,
            error: error instanceof Error ? error.message : "Unknown query error",
          });
        }
      }

      schedule(refreshInterval);
    }

    return () => {
      cancelled = true;
      if (timer !== undefined) {
        window.clearTimeout(timer);
      }
    };
  }, [key, refreshInterval, revision, retryIndex]);

  return {
    ...state,
    retry: () => {
      if (state.loading) return;
      const cached = panelQueryCache.get(key);
      if (cached) cached.fetchedAt = 0;
      setRetry((n) => n + 1);
    },
  };
}

export function invalidatePanelQueries() {
  // Keep each last successful result visible during a refresh. Responses that
  // started before a mutation must not populate the cache afterwards.
  for (const [key, entry] of panelQueryCache) {
    if (entry.result) panelQueryCache.set(key, { result: entry.result, fetchedAt: 0 });
    else panelQueryCache.delete(key);
  }
}

export function clearPanelQueryCache() {
  panelQueryCache.clear();
}

function getInitialQueryState(key: string, refreshInterval: number): QueryState {
  const cached = getFreshCachedPanelQuery(key, refreshInterval);
  if (cached) {
    return { result: cached.result, loading: false };
  }

  const stale = panelQueryCache.get(key);
  if (stale?.result) {
    return { result: stale.result, loading: true };
  }

  return { loading: true };
}

function getFreshCachedPanelQuery(key: string, refreshInterval: number) {
  const cached = panelQueryCache.get(key);
  if (!cached?.result) {
    return undefined;
  }

  return Date.now() - cached.fetchedAt < getCacheTtl(refreshInterval) ? cached : undefined;
}

function getNextRefreshDelay(fetchedAt: number, refreshInterval: number) {
  return Math.max(1000, getCacheTtl(refreshInterval) - (Date.now() - fetchedAt));
}

function getCacheTtl(refreshInterval: number) {
  return Math.max(5000, refreshInterval);
}

async function fetchPanelQuery(panel: ChartSpec, key: string) {
  const cached = panelQueryCache.get(key);
  if (cached?.promise) {
    return cached.promise;
  }

  const promise = apiClient
    .executePanel(panel, { moneyPrecision: "full" })
    .then((result) => {
      if (panelQueryCache.get(key)?.promise !== promise) return result;
      panelQueryCache.set(key, {
        result,
        fetchedAt: Date.now(),
      });
      trimPanelQueryCache();
      return result;
    })
    .finally(() => {
      const active = panelQueryCache.get(key);
      if (active?.promise === promise) {
        if (active.result) {
          panelQueryCache.set(key, {
            result: active.result,
            fetchedAt: active.fetchedAt,
          });
        } else {
          panelQueryCache.delete(key);
        }
      }
    });

  panelQueryCache.set(key, {
    result: cached?.result,
    fetchedAt: cached?.fetchedAt ?? 0,
    promise,
  });

  return promise;
}

function trimPanelQueryCache() {
  while (panelQueryCache.size > PANEL_QUERY_CACHE_LIMIT) {
    const oldestKey = panelQueryCache.keys().next().value;
    if (!oldestKey) {
      return;
    }
    panelQueryCache.delete(oldestKey);
  }
}
