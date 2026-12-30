"use client";

import { useEffect, useState } from "react";

export type PollingState<T> =
  | { status: "loading" }
  | { status: "success"; data: T; reconnecting: boolean }
  | { status: "error"; error: unknown };

export interface UsePollingOptions<T> {
  fetcher: (signal: AbortSignal) => Promise<T>;
  intervalMs: number;
  maxBackoffMs: number;
  shouldContinue: (data: T) => boolean;
  // Errors that should stop polling outright (e.g. a 404 — there's no point
  // retrying a resource that doesn't exist) instead of retrying with backoff.
  isFatal?: (error: unknown) => boolean;
  // Restarts the poll loop from scratch when any value here changes (e.g. an
  // id in the URL) — same idea as a useEffect dependency array.
  deps?: unknown[];
}

// The shared skeleton behind useBriefs/useBrief: repeatedly call `fetcher`,
// decide whether to schedule another attempt via `shouldContinue`, and keep
// retrying transient failures with capped exponential backoff instead of
// giving up after one bad request. Callers own what the data/error *mean*
// (e.g. mapping a 404 into a "not found" page state) — this hook only owns
// the polling mechanics.
export function usePolling<T>(options: UsePollingOptions<T>): {
  state: PollingState<T>;
  refresh: () => void;
} {
  const { fetcher, intervalMs, maxBackoffMs, shouldContinue, isFatal, deps = [] } = options;
  const [state, setState] = useState<PollingState<T>>({ status: "loading" });
  const [refreshToken, setRefreshToken] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let failureStreak = 0;

    async function tick() {
      try {
        const data = await fetcher(controller.signal);
        if (controller.signal.aborted) return;
        failureStreak = 0;
        setState({ status: "success", data, reconnecting: false });
        if (shouldContinue(data)) timeout = setTimeout(tick, intervalMs);
      } catch (error) {
        if (controller.signal.aborted) return;
        if (isFatal?.(error)) {
          setState({ status: "error", error });
          return;
        }
        failureStreak += 1;
        setState((current) =>
          current.status === "success"
            ? { ...current, reconnecting: true }
            : { status: "error", error },
        );
        const backoff = Math.min(intervalMs * 2 ** failureStreak, maxBackoffMs);
        timeout = setTimeout(tick, backoff);
      }
    }

    tick();
    return () => {
      controller.abort();
      if (timeout) clearTimeout(timeout);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `deps` is the caller's own dependency list, spread in deliberately.
  }, [refreshToken, ...deps]);

  return { state, refresh: () => setRefreshToken((token) => token + 1) };
}
